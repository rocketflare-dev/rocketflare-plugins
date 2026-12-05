/**
 * `/api/analytics` characterised (written green on 3.17.0, BEFORE the handlers moved into
 * services, and unchanged after): what `analytics-pages.test.ts` and `dashboard-visibility.test.ts`
 * do not already pin — the order of the checks on every handler (a bad body, no role, a bad id, a
 * missing row, a template rule), the exact error envelopes the plugin itself writes, the keys of
 * every answer, the empty body of a delete, and the activity each write records.
 *
 * A 403 or 404 the KIT writes (`ctx.guard`, `ctx.uuid`) is pinned by status and code only, plus the
 * message where the plugin chooses it, so the file holds on every kit the plugin supports.
 */

import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { activityEvents } from '@rocketflare/kit-sdk/schema-symbols'
import {
  createTestSession,
  createTestTenantWithUser,
  createTestUser,
  json,
  linkUserToTenant,
  request,
  sessionCookieHeader,
  setupTestDatabase,
} from '@rocketflare/kit-testkit/integration'
import { analyticsPages } from '@rocketflare/plugin-analytics/public'
import { and, asc, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'

const db = setupTestDatabase()
const ORIGIN = { Origin: 'http://localhost:3001' }
const PAGE_KEYS = [
  'config',
  'createdAt',
  'createdBy',
  'description',
  'groups',
  'id',
  'isDefault',
  'name',
  'order',
  'slug',
  'templateKey',
  'tenantId',
  'updatedAt',
  'visibility',
]

async function org() {
  const { user, tenant } = await createTestTenantWithUser(db, 'owner')
  const owner = {
    ...sessionCookieHeader(await createTestSession(db, user.id, tenant.id)),
    ...ORIGIN,
  }
  const m = await createTestUser(db)
  await linkUserToTenant(db, m.id, tenant.id, 'member')
  const member = { ...sessionCookieHeader(await createTestSession(db, m.id, tenant.id)), ...ORIGIN }
  return { user, tenant, owner, member }
}

type Headers = Record<string, string>
const call = (method: string, path: string, headers: Headers, body?: unknown) =>
  request(
    `/api/analytics${path}`,
    { method, headers },
    body === undefined ? undefined : { json: body }
  )

async function envelope(res: Response) {
  return { status: res.status, body: await json<Record<string, unknown>>(res) }
}

async function templatePage(o: Awaited<ReturnType<typeof org>>) {
  const list = await json<{ items: Array<{ id: string }> }>(await call('GET', '/pages', o.owner))
  const id = list.items[0]?.id
  if (!id) throw new Error('no template page')
  return id
}

async function userPage(o: Awaited<ReturnType<typeof org>>, name = 'Mine') {
  return (await json<{ id: string }>(await call('POST', '/pages', o.owner, { name }))).id
}

const MISSING = '00000000-0000-4000-8000-000000000000'

describe('the answers’ shapes', () => {
  it('GET /pages is { items } of the page DTO; GET /pages/:id the DTO alone', async () => {
    const o = await org()
    const list = await json<Record<string, unknown>>(await call('GET', '/pages', o.member))
    expect(Object.keys(list)).toEqual(['items'])
    const items = list.items as Array<Record<string, unknown>>
    expect(Object.keys(items[0] ?? {}).sort()).toEqual(PAGE_KEYS)
    expect(items[0]).toMatchObject({ visibility: 'tenant', groups: [], createdBy: null })
    const one = await call('GET', `/pages/${items[0]?.id}`, o.member)
    expect(one.status).toBe(200)
    expect(await json(one)).toEqual(items[0])
  })

  it('POST /pages is 201 with the DTO; defaults: description null, order 100, not default', async () => {
    const o = await org()
    const res = await call('POST', '/pages', o.owner, { name: 'Fresh' })
    expect(res.status).toBe(201)
    const body = await json<Record<string, unknown>>(res)
    expect(Object.keys(body).sort()).toEqual(PAGE_KEYS)
    expect(body).toMatchObject({
      slug: 'fresh',
      name: 'Fresh',
      description: null,
      templateKey: null,
      isDefault: false,
      order: 100,
      createdBy: o.user.id,
      visibility: 'tenant',
      groups: [],
      config: { layoutMode: 'rows', rows: [], portlets: [] },
    })
  })

  it('PATCH answers the DTO with groups empty; DELETE is 204 with an empty body', async () => {
    const o = await org()
    const id = await userPage(o)
    const patched = await call('PATCH', `/pages/${id}`, o.owner, {
      description: 'd',
      isDefault: true,
    })
    expect(patched.status).toBe(200)
    const body = await json<Record<string, unknown>>(patched)
    expect(Object.keys(body).sort()).toEqual(PAGE_KEYS)
    expect(body).toMatchObject({ description: 'd', isDefault: true, groups: [] })
    const del = await call('DELETE', `/pages/${id}`, o.owner)
    expect(del.status).toBe(204)
    expect(await del.text()).toBe('')
  })

  it('PUT /pages/:id/visibility answers the DTO with its groups', async () => {
    const o = await org()
    const id = await userPage(o)
    const res = await call('PUT', `/pages/${id}/visibility`, o.owner, {
      visibility: 'tenant',
      groupIds: [],
    })
    expect(res.status).toBe(200)
    const body = await json<Record<string, unknown>>(res)
    expect(Object.keys(body).sort()).toEqual(PAGE_KEYS)
    expect(body).toMatchObject({ id, visibility: 'tenant', groups: [] })
  })

  it('GET /templates is { items: [{ key, name, description }] } for a member', async () => {
    const o = await org()
    const res = await call('GET', '/templates', o.member)
    expect(res.status).toBe(200)
    const body = await json<{ items: Array<Record<string, unknown>> }>(res)
    expect(Object.keys(body)).toEqual(['items'])
    expect(Object.keys(body.items[0] ?? {})).toEqual(['key', 'name', 'description'])
  })

  it('POST /templates/recreate is { created, reset }', async () => {
    const o = await org()
    const res = await call('POST', '/templates/recreate', o.owner)
    expect(res.status).toBe(200)
    expect(Object.keys(await json(res))).toEqual(['created', 'reset'])
  })

  it('POST /facts/refresh is 202 with the job, of this plugin’s type', async () => {
    const o = await org()
    const res = await call('POST', '/facts/refresh', o.owner)
    expect(res.status).toBe(202)
    const body = await json<Record<string, unknown>>(res)
    expect(Object.keys(body)).toEqual(['jobId', 'type', 'enqueuedAt'])
    expect(body.type).toBe('analytics.refresh-facts')
  })

  it('GET /facts/status is { items } of the freshness rows', async () => {
    const o = await org()
    const res = await call('GET', '/facts/status', o.owner)
    expect(res.status).toBe(200)
    const body = await json<Record<string, unknown>>(res)
    expect(Object.keys(body)).toEqual(['items'])
  })
})

describe('the order of the checks', () => {
  it('POST /pages: an invalid body is 400 before the role; a member is then 403', async () => {
    const o = await org()
    const bad = await envelope(await call('POST', '/pages', o.member, {}))
    expect(bad).toMatchObject({ status: 400, body: { code: ERROR_CODES.validationFailed } })
    const denied = await envelope(await call('POST', '/pages', o.member, { name: 'x' }))
    expect(denied).toMatchObject({
      status: 403,
      body: { statusCode: 403, code: ERROR_CODES.forbidden },
    })
  })

  it('GET /pages/:id: a malformed id is the kit’s 404; a missing one is the plugin’s', async () => {
    const o = await org()
    const bad = await envelope(await call('GET', '/pages/not-a-uuid', o.member))
    expect(bad).toMatchObject({ status: 404, body: { statusCode: 404, code: 'not_found' } })
    const missing = await envelope(await call('GET', `/pages/${MISSING}`, o.member))
    expect(missing).toEqual({
      status: 404,
      body: { error: 'Dashboard not found', statusCode: 404, code: 'not_found' },
    })
  })

  it('PATCH /pages/:id: body 400, then role 403, then id 404, then row 404', async () => {
    const o = await org()
    expect(await envelope(await call('PATCH', '/pages/not-a-uuid', o.member, {}))).toMatchObject({
      status: 400,
      body: { code: ERROR_CODES.validationFailed },
    })
    expect(
      await envelope(await call('PATCH', '/pages/not-a-uuid', o.member, { name: 'x' }))
    ).toMatchObject({ status: 403, body: { code: ERROR_CODES.forbidden } })
    expect(
      await envelope(await call('PATCH', '/pages/not-a-uuid', o.owner, { name: 'x' }))
    ).toMatchObject({ status: 404, body: { code: 'not_found' } })
    expect(
      await envelope(await call('PATCH', `/pages/${MISSING}`, o.owner, { name: 'x' }))
    ).toEqual({
      status: 404,
      body: { error: 'Dashboard not found', statusCode: 404, code: 'not_found' },
    })
  })

  it('DELETE /pages/:id: role 403, then id 404, then row 404, then the template rule', async () => {
    const o = await org()
    expect(await envelope(await call('DELETE', '/pages/not-a-uuid', o.member))).toMatchObject({
      status: 403,
      body: { code: ERROR_CODES.forbidden },
    })
    expect(await envelope(await call('DELETE', '/pages/not-a-uuid', o.owner))).toMatchObject({
      status: 404,
      body: { code: 'not_found' },
    })
    expect(await envelope(await call('DELETE', `/pages/${MISSING}`, o.owner))).toEqual({
      status: 404,
      body: { error: 'Dashboard not found', statusCode: 404, code: 'not_found' },
    })
    const tpl = await templatePage(o)
    expect(await envelope(await call('DELETE', `/pages/${tpl}`, o.member))).toMatchObject({
      status: 403,
      body: { code: ERROR_CODES.forbidden },
    })
    expect(await envelope(await call('DELETE', `/pages/${tpl}`, o.owner))).toEqual({
      status: 403,
      body: {
        error: 'Template dashboards cannot be deleted — reset them instead',
        statusCode: 403,
        code: 'template_page',
      },
    })
  })

  it('POST /pages/:id/reset: role 403, id 404, row 404, user page 400, lost template 404', async () => {
    const o = await org()
    expect(await envelope(await call('POST', '/pages/not-a-uuid/reset', o.member))).toMatchObject({
      status: 403,
      body: { code: ERROR_CODES.forbidden },
    })
    expect(await envelope(await call('POST', '/pages/not-a-uuid/reset', o.owner))).toMatchObject({
      status: 404,
      body: { code: 'not_found' },
    })
    expect(await envelope(await call('POST', `/pages/${MISSING}/reset`, o.owner))).toEqual({
      status: 404,
      body: { error: 'Dashboard not found', statusCode: 404, code: 'not_found' },
    })
    const mine = await userPage(o)
    expect(await envelope(await call('POST', `/pages/${mine}/reset`, o.owner))).toEqual({
      status: 400,
      body: {
        error: 'Only template dashboards can be reset',
        statusCode: 400,
        code: 'not_a_template_page',
      },
    })
    const [lost] = await db
      .insert(analyticsPages)
      .values({
        tenantId: o.tenant.id,
        slug: 'gone-template',
        name: 'Gone',
        templateKey: 'gone-template',
        config: { layoutMode: 'rows', rows: [], portlets: [] } as never,
      })
      .returning({ id: analyticsPages.id })
    expect(await envelope(await call('POST', `/pages/${lost?.id}/reset`, o.owner))).toEqual({
      status: 404,
      body: {
        error: 'Template "gone-template" no longer exists',
        statusCode: 404,
        code: 'template_not_found',
      },
    })
  })

  it('PUT /pages/:id/visibility: body 400, role 403, id 404, row 404, then the groups', async () => {
    const o = await org()
    const body = { visibility: 'tenant', groupIds: [] }
    expect(
      await envelope(await call('PUT', '/pages/not-a-uuid/visibility', o.member, {}))
    ).toMatchObject({ status: 400, body: { code: ERROR_CODES.validationFailed } })
    expect(
      await envelope(await call('PUT', '/pages/not-a-uuid/visibility', o.member, body))
    ).toMatchObject({ status: 403, body: { code: ERROR_CODES.forbidden } })
    expect(
      await envelope(await call('PUT', '/pages/not-a-uuid/visibility', o.owner, body))
    ).toMatchObject({ status: 404, body: { code: 'not_found' } })
    expect(
      await envelope(await call('PUT', `/pages/${MISSING}/visibility`, o.owner, body))
    ).toEqual({
      status: 404,
      body: { error: 'Dashboard not found', statusCode: 404, code: 'not_found' },
    })
    // A group that is not this organisation's is refused by the kit's resolver, after the row.
    const mine = await userPage(o)
    const foreign = await envelope(
      await call('PUT', `/pages/${mine}/visibility`, o.owner, {
        visibility: 'groups',
        groupIds: [MISSING],
      })
    )
    expect(foreign.status).toBeGreaterThanOrEqual(400)
    expect(foreign.status).toBeLessThan(500)
    const [row] = await db
      .select({ visibility: analyticsPages.visibility })
      .from(analyticsPages)
      .where(and(eq(analyticsPages.tenantId, o.tenant.id), eq(analyticsPages.id, mine)))
    expect(row?.visibility).toBe('tenant')
  })

  it('POST /templates/recreate is 403 for a member', async () => {
    const o = await org()
    expect(await envelope(await call('POST', '/templates/recreate', o.member))).toMatchObject({
      status: 403,
      body: { statusCode: 403, code: ERROR_CODES.forbidden },
    })
  })

  it('the fact routes are admin-level, in the plugin’s own words', async () => {
    const o = await org()
    expect(await envelope(await call('GET', '/facts/status', o.member))).toEqual({
      status: 403,
      body: {
        error: 'Only admins can read fact-table status',
        statusCode: 403,
        code: ERROR_CODES.forbidden,
      },
    })
    expect(await envelope(await call('POST', '/facts/refresh', o.member))).toEqual({
      status: 403,
      body: {
        error: 'Only admins can rebuild fact tables',
        statusCode: 403,
        code: ERROR_CODES.forbidden,
      },
    })
  })
})

describe('the activity each write records', () => {
  it('created, updated, visibility_changed, reset and deleted, with their metadata', async () => {
    const o = await org()
    const tpl = await templatePage(o)
    const id = await userPage(o, 'Logged')
    await call('PATCH', `/pages/${id}`, o.owner, { name: 'Logged 2', order: 3 })
    await call('PUT', `/pages/${id}/visibility`, o.owner, { visibility: 'tenant', groupIds: [] })
    await call('POST', `/pages/${tpl}/reset`, o.owner)
    await call('DELETE', `/pages/${id}`, o.owner)
    const rows = await db
      .select({
        type: activityEvents.type,
        userId: activityEvents.userId,
        subjectType: activityEvents.subjectType,
        subjectId: activityEvents.subjectId,
        metadata: activityEvents.metadata,
      })
      .from(activityEvents)
      .where(
        and(eq(activityEvents.tenantId, o.tenant.id), eq(activityEvents.subjectType, 'Dashboard'))
      )
      .orderBy(asc(activityEvents.createdAt))
    const byType = Object.fromEntries(rows.map(r => [r.type, r]))
    expect(Object.keys(byType).sort()).toEqual([
      'dashboard.created',
      'dashboard.deleted',
      'dashboard.reset',
      'dashboard.updated',
      'dashboard.visibility_changed',
    ])
    for (const r of rows) expect(r.userId).toBe(o.user.id)
    expect(byType['dashboard.created']).toMatchObject({
      subjectId: id,
      metadata: { name: 'Logged' },
    })
    expect(byType['dashboard.updated']).toMatchObject({
      subjectId: id,
      metadata: { fields: ['name', 'order'] },
    })
    expect(byType['dashboard.visibility_changed']).toMatchObject({
      subjectId: id,
      metadata: { visibility: 'tenant', groupIds: [] },
    })
    expect(byType['dashboard.reset']).toMatchObject({
      subjectId: tpl,
      metadata: { templateKey: 'tenant-overview' },
    })
    expect(byType['dashboard.deleted']).toMatchObject({
      subjectId: id,
      metadata: { name: 'Logged 2' },
    })
  })

  it('a refused write records nothing', async () => {
    const o = await org()
    const tpl = await templatePage(o)
    await call('DELETE', `/pages/${tpl}`, o.owner)
    await call('POST', '/pages', o.member, { name: 'x' })
    await call('PATCH', `/pages/${MISSING}`, o.owner, { name: 'x' })
    const rows = await db
      .select({ type: activityEvents.type })
      .from(activityEvents)
      .where(eq(activityEvents.tenantId, o.tenant.id))
    expect(rows.filter(r => r.type.startsWith('dashboard.'))).toEqual([])
  })
})
