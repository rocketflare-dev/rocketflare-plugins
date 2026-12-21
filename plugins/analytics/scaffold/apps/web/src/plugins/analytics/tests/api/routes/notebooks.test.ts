/**
 * `/api/analytics/notebooks`: who may see and change a notebook, the dashboards' rules with a
 * private default. A new notebook is its author's (and admin-level readers'); its author shares it
 * with groups or the organisation; a reader it is shared with may open it but not change, share or
 * delete it (403 `not_notebook_author`); `manage Dashboard` may do all of it. A notebook the reader
 * may not see is the same 404 as a missing one, and another organisation sees nothing, whatever
 * the notebook's visibility says. No session is 401.
 */

import { ERROR_CODES } from '@rocketflare/kit-contracts/errors'
import { groupMembers, groups, groupTypes } from '@rocketflare/kit-sdk/schema-symbols'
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
import {
  analyticsNotebookListResponseSchema,
  analyticsNotebookSchema,
} from '@rocketflare/plugin-analytics/contracts'
import { describe, expect, it } from 'vitest'

const db = setupTestDatabase()
const ORIGIN = { Origin: 'http://localhost:3001' }
const BASE = '/api/analytics/notebooks'

type Cookie = Record<string, string>

async function organisation() {
  const { user, tenant } = await createTestTenantWithUser(db, 'owner')
  const owner = {
    user,
    cookie: { ...sessionCookieHeader(await createTestSession(db, user.id, tenant.id)), ...ORIGIN },
  }
  return { tenant, owner }
}

async function memberOf(tenantId: string) {
  const user = await createTestUser(db)
  await linkUserToTenant(db, user.id, tenantId, 'member')
  return {
    user,
    cookie: { ...sessionCookieHeader(await createTestSession(db, user.id, tenantId)), ...ORIGIN },
  }
}

async function groupWith(tenantId: string, userIds: string[]): Promise<string> {
  const [type] = await db
    .insert(groupTypes)
    .values({ tenantId, name: `Team ${crypto.randomUUID()}` })
    .returning()
  const [group] = await db
    .insert(groups)
    .values({ tenantId, groupTypeId: type?.id ?? '', name: `Group ${crypto.randomUUID()}` })
    .returning()
  const groupId = group?.id ?? ''
  for (const userId of userIds) await db.insert(groupMembers).values({ tenantId, groupId, userId })
  return groupId
}

const post = (cookie: Cookie, body: unknown) =>
  request(BASE, { method: 'POST', headers: cookie }, { json: body })

async function create(cookie: Cookie, title: string) {
  const res = await post(cookie, { title })
  expect(res.status).toBe(201)
  return analyticsNotebookSchema.parse(await json(res))
}

const share = (cookie: Cookie, id: string, body: unknown) =>
  request(`${BASE}/${id}/visibility`, { method: 'PUT', headers: cookie }, { json: body })

async function listIds(cookie: Cookie) {
  const list = analyticsNotebookListResponseSchema.parse(
    await json(await request(BASE, { headers: cookie }))
  )
  return list.items.map(i => i.id)
}

describe('/api/analytics/notebooks', () => {
  it('an author creates, opens, autosaves and renames their own notebook', async () => {
    const { tenant } = await organisation()
    const m = await memberOf(tenant.id)
    const nb = await create(m.cookie, 'Members by month')
    expect(nb).toMatchObject({
      title: 'Members by month',
      createdBy: m.user.id,
      config: {},
      visibility: 'groups',
      groups: [],
    })
    expect(await listIds(m.cookie)).toContain(nb.id)

    const saved = await request(
      `${BASE}/${nb.id}`,
      { method: 'PATCH', headers: m.cookie },
      { json: { config: { blocks: [{ id: 'b1' }] }, title: 'Members' } }
    )
    expect(saved.status).toBe(200)
    const open = analyticsNotebookSchema.parse(
      await json(await request(`${BASE}/${nb.id}`, { headers: m.cookie }))
    )
    expect(open).toMatchObject({ title: 'Members', config: { blocks: [{ id: 'b1' }] } })
  })

  it('a new notebook is private: another member neither lists nor opens it; an admin does', async () => {
    const { tenant, owner } = await organisation()
    const author = await memberOf(tenant.id)
    const other = await memberOf(tenant.id)
    const nb = await create(author.cookie, 'Mine')

    expect(await listIds(other.cookie)).not.toContain(nb.id)
    for (const [method, body] of [
      ['GET', undefined],
      ['PATCH', { title: 'x' }],
      ['DELETE', undefined],
    ] as const) {
      const res = await request(
        `${BASE}/${nb.id}`,
        { method, headers: other.cookie },
        body ? { json: body } : undefined
      )
      expect(res.status, method).toBe(404)
    }
    expect((await share(other.cookie, nb.id, { visibility: 'tenant', groupIds: [] })).status).toBe(
      404
    )

    expect(await listIds(owner.cookie)).toContain(nb.id)
    expect((await request(`${BASE}/${nb.id}`, { headers: owner.cookie })).status).toBe(200)
  })

  it('shared with the organisation, every member opens it but only its author or an admin changes it', async () => {
    const { tenant, owner } = await organisation()
    const author = await memberOf(tenant.id)
    const other = await memberOf(tenant.id)
    const nb = await create(author.cookie, 'Shared')

    const shared = await share(author.cookie, nb.id, { visibility: 'tenant', groupIds: [] })
    expect(shared.status).toBe(200)
    expect(analyticsNotebookSchema.parse(await json(shared)).visibility).toBe('tenant')
    expect(await listIds(other.cookie)).toContain(nb.id)
    expect((await request(`${BASE}/${nb.id}`, { headers: other.cookie })).status).toBe(200)

    const patch = await request(
      `${BASE}/${nb.id}`,
      { method: 'PATCH', headers: other.cookie },
      { json: { title: 'Taken' } }
    )
    expect(patch.status).toBe(403)
    expect(await json(patch)).toMatchObject({ code: 'not_notebook_author' })
    expect((await share(other.cookie, nb.id, { visibility: 'groups', groupIds: [] })).status).toBe(
      403
    )
    expect(
      (await request(`${BASE}/${nb.id}`, { method: 'DELETE', headers: other.cookie })).status
    ).toBe(403)

    const byAdmin = await request(`${BASE}/${nb.id}`, { method: 'DELETE', headers: owner.cookie })
    expect(byAdmin.status).toBe(204)
    expect((await request(`${BASE}/${nb.id}`, { headers: author.cookie })).status).toBe(404)
  })

  it('shared with a group, its members open it and nobody else does; a member shares only with their own groups', async () => {
    const { tenant } = await organisation()
    const author = await memberOf(tenant.id)
    const inGroup = await memberOf(tenant.id)
    const outsider = await memberOf(tenant.id)
    const theirs = await groupWith(tenant.id, [author.user.id, inGroup.user.id])
    const notTheirs = await groupWith(tenant.id, [outsider.user.id])
    const nb = await create(author.cookie, 'For the team')

    const refused = await share(author.cookie, nb.id, {
      visibility: 'groups',
      groupIds: [notTheirs],
    })
    expect(refused.status).toBe(403)
    expect(
      (await share(author.cookie, nb.id, { visibility: 'groups', groupIds: [theirs] })).status
    ).toBe(200)

    expect(await listIds(inGroup.cookie)).toContain(nb.id)
    expect((await request(`${BASE}/${nb.id}`, { headers: inGroup.cookie })).status).toBe(200)
    expect(await listIds(outsider.cookie)).not.toContain(nb.id)
    expect((await request(`${BASE}/${nb.id}`, { headers: outsider.cookie })).status).toBe(404)
  })

  it('an author deletes their own notebook', async () => {
    const { tenant } = await organisation()
    const m = await memberOf(tenant.id)
    const nb = await create(m.cookie, 'Scratch')
    expect(
      (await request(`${BASE}/${nb.id}`, { method: 'DELETE', headers: m.cookie })).status
    ).toBe(204)
  })

  it('another organisation sees nothing and changes nothing, even of a notebook shared organisation-wide', async () => {
    const a = await organisation()
    const b = await organisation()
    const nb = await create(a.owner.cookie, 'A only')
    expect(
      (await share(a.owner.cookie, nb.id, { visibility: 'tenant', groupIds: [] })).status
    ).toBe(200)

    expect(await listIds(b.owner.cookie)).not.toContain(nb.id)
    for (const [method, body] of [
      ['GET', undefined],
      ['PATCH', { title: 'x' }],
      ['DELETE', undefined],
    ] as const) {
      const res = await request(
        `${BASE}/${nb.id}`,
        { method, headers: b.owner.cookie },
        body ? { json: body } : undefined
      )
      expect(res.status, method).toBe(404)
    }
    expect(
      (await share(b.owner.cookie, nb.id, { visibility: 'groups', groupIds: [] })).status
    ).toBe(404)
    // …and A's notebook is intact.
    const intact = analyticsNotebookSchema.parse(
      await json(await request(`${BASE}/${nb.id}`, { headers: a.owner.cookie }))
    )
    expect(intact).toMatchObject({ title: 'A only', visibility: 'tenant' })
  })

  it('401 without a session; a bad id is 404; an empty title is 400', async () => {
    const res = await request(BASE)
    expect(res.status).toBe(401)
    expect(await json(res)).toMatchObject({ code: ERROR_CODES.unauthorized })
    const { owner } = await organisation()
    expect((await request(`${BASE}/not-a-uuid`, { headers: owner.cookie })).status).toBe(404)
    expect((await post(owner.cookie, { title: '   ' })).status).toBe(400)
  })
})
