/**
 * What `/api/inbox` answers on every failure path, pinned BEFORE the routes were thinned into the
 * plugin's services, so the move is provably byte-for-byte: each status, error envelope
 * (`{ error, statusCode, code, details? }`) and download header, and the ORDER of the checks — the
 * body or query first (`validate()`), then the role, then the id's shape, then the row, then its
 * stored object. The response keys, the list's order, filters and paging, the queued parse and the
 * activity a settings change and a delete record are pinned too.
 */

import { activityEvents } from '@rocketflare/kit-sdk/schema-symbols'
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
} from '@rocketflare/kit-testkit/integration'
import { inboxAttachments, inboxMessages } from '@rocketflare/plugin-inbox/public'
import { and, eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'

const db = setupTestDatabase()
const BASE = '/api/inbox'
const ORIGIN = { Origin: 'http://localhost:3000' }
const env = createTestEnv()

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

async function activities(type: string) {
  return db
    .select()
    .from(activityEvents)
    .where(and(eq(activityEvents.tenantId, tenantId), eq(activityEvents.type, type)))
}

const prefix = (id: string) => `tenants/${tenantId}/inbox/${id}`

/** A stored message, written directly: `withObjects` puts its raw (and HTML) bytes in R2 too. */
async function seedMessage(opts: {
  subject: string
  receivedAt: Date
  status?: string
  kind?: string
  html?: boolean
  withObjects?: boolean
}) {
  const id = crypto.randomUUID()
  const [row] = await db
    .insert(inboxMessages)
    .values({
      id,
      tenantId,
      status: opts.status ?? 'parsed',
      kind: opts.kind ?? 'message',
      envelopeFrom: 'me@gmail.com',
      fromAddress: 'receipts@stripe.com',
      fromName: 'Stripe',
      toAddress: 'order@example.test',
      subject: opts.subject,
      receivedAt: opts.receivedAt,
      rawKey: `${prefix(id)}/raw.eml`,
      rawSize: 11,
      htmlKey: opts.html ? `${prefix(id)}/body.html` : null,
      textBody: 'hello',
    })
    .returning()
  if (!row) throw new Error('no row')
  if (opts.withObjects) {
    await env.FILES.put(row.rawKey, 'raw message')
    if (row.htmlKey) await env.FILES.put(row.htmlKey, '<p>hi</p>')
  }
  return row
}

const forbidden = (action: string, subject: string) => ({
  error: `You do not have permission to ${action} ${subject}`,
  statusCode: 403,
  code: 'forbidden',
})
const badId = { error: 'Not found: id', statusCode: 404, code: 'not_found' }
const MISSING = '00000000-0000-4000-8000-000000000000'

beforeAll(async () => {
  tenantId = (await createTestTenant(db)).id
  const o = await person('owner', tenantId)
  ownerId = o.id
  owner = o.cookie
  member = (await person('member', tenantId)).cookie
})

describe('settings', () => {
  const put = (cookie: Record<string, string>, body: unknown) =>
    request(`${BASE}/settings`, { method: 'PUT', headers: cookie }, { json: body })

  it('GET answers the defaults before anything is saved, in one shape', async () => {
    const res = await request(`${BASE}/settings`, { headers: member })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      enabled: false,
      localPart: null,
      allowedSenders: [],
      requireAuthentication: true,
      ingestToKnowledge: true,
      confirmationWindowUntil: null,
      updatedAt: null,
    })
  })

  it('PUT validates the body first, then the role, then the address', async () => {
    const invalid = await put(member, {})
    expect(invalid.status).toBe(400)
    expect(await invalid.json()).toMatchObject({ statusCode: 400, code: 'validation_failed' })
    const denied = await put(member, { enabled: true })
    expect(denied.status).toBe(403)
    expect(await denied.json()).toEqual(forbidden('manage', 'InboxSettings'))
    const noAddress = await put(owner, { enabled: true })
    expect(noAddress.status).toBe(400)
    expect(await noAddress.json()).toEqual({
      error: 'Choose an address before turning the inbox on',
      statusCode: 400,
      code: 'inbox_local_part_required',
    })
  })

  it('PUT answers the saved settings, records the change, and 409s a taken address', async () => {
    const localPart = `order-${crypto.randomUUID().slice(0, 8)}`
    const res = await put(owner, {
      enabled: true,
      localPart,
      allowedSenders: ['me@gmail.com', 'me@gmail.com'],
    })
    expect(res.status).toBe(200)
    const body = await json<Record<string, unknown>>(res)
    expect(Object.keys(body)).toEqual([
      'enabled',
      'localPart',
      'allowedSenders',
      'requireAuthentication',
      'ingestToKnowledge',
      'confirmationWindowUntil',
      'updatedAt',
    ])
    expect(body).toMatchObject({ enabled: true, localPart, allowedSenders: ['me@gmail.com'] })
    expect(body.confirmationWindowUntil).toEqual(expect.any(String))
    const [activity] = await activities('inbox.settings.updated')
    expect(activity).toMatchObject({
      userId: ownerId,
      subjectType: 'InboxSettings',
      metadata: { enabled: true, localPart, allowedSenders: 1 },
    })

    const other = await createTestTenant(db)
    const otherOwner = await person('owner', other.id)
    const taken = await put(otherOwner.cookie, { localPart })
    expect(taken.status).toBe(409)
    expect(await taken.json()).toEqual({
      error: 'That address is already taken',
      statusCode: 409,
      code: 'inbox_local_part_taken',
    })
  })
})

describe('messages', () => {
  let older: Awaited<ReturnType<typeof seedMessage>>
  let newer: Awaited<ReturnType<typeof seedMessage>>
  let failed: Awaited<ReturnType<typeof seedMessage>>
  let attachmentId: string
  let missingAttachmentId: string

  beforeAll(async () => {
    older = await seedMessage({
      subject: 'older',
      receivedAt: new Date('2026-01-01T00:00:00Z'),
      html: true,
      withObjects: true,
    })
    newer = await seedMessage({
      subject: 'newer',
      receivedAt: new Date('2026-03-01T00:00:00Z'),
      kind: 'confirmation',
      html: true,
    })
    failed = await seedMessage({
      subject: 'failed',
      receivedAt: new Date('2026-02-01T00:00:00Z'),
      status: 'failed',
    })
    const [a, b] = await db
      .insert(inboxAttachments)
      .values([
        {
          tenantId,
          messageId: older.id,
          filename: 'a"b.pdf',
          contentType: 'application/pdf',
          size: 3,
          sha256: 'x',
          storageKey: `${prefix(older.id)}/att-1`,
        },
        {
          tenantId,
          messageId: older.id,
          filename: 'gone.pdf',
          contentType: 'application/pdf',
          size: 3,
          sha256: 'y',
          storageKey: `${prefix(older.id)}/att-2`,
        },
      ])
      .returning()
    attachmentId = a?.id ?? ''
    missingAttachmentId = b?.id ?? ''
    await env.FILES.put(`${prefix(older.id)}/att-1`, 'PDF')
  })

  it('lists newest first in pages, filtered by status and kind', async () => {
    const page = await json<{ items: Record<string, unknown>[]; pagination: unknown }>(
      await request(`${BASE}/messages?pageSize=2`, { headers: member }, { env })
    )
    expect(Object.keys(page)).toEqual(['items', 'pagination'])
    expect(page.pagination).toEqual({ page: 1, pageSize: 2, total: 3, totalPages: 2 })
    expect(page.items.map(i => i.subject)).toEqual(['newer', 'failed'])
    expect(Object.keys(page.items[0] ?? {})).toEqual([
      'id',
      'status',
      'kind',
      'envelopeFrom',
      'fromAddress',
      'fromName',
      'toAddress',
      'subaddress',
      'subject',
      'sentAt',
      'receivedAt',
      'attachmentCount',
      'rawSize',
      'parentMessageId',
      'forwardedBy',
      'forwardedCount',
    ])
    const byStatus = await json<{ items: { subject: string }[] }>(
      await request(`${BASE}/messages?status=failed`, { headers: member }, { env })
    )
    expect(byStatus.items.map(i => i.subject)).toEqual(['failed'])
    const byKind = await json<{ items: { subject: string }[] }>(
      await request(`${BASE}/messages?kind=confirmation`, { headers: member }, { env })
    )
    expect(byKind.items.map(i => i.subject)).toEqual(['newer'])
    expect(
      await json(await request(`${BASE}/messages?pageSize=2&page=9`, { headers: member }, { env }))
    ).toEqual({ items: [], pagination: { page: 9, pageSize: 2, total: 3, totalPages: 2 } })
    for (const q of ['status=lost', 'kind=spam', 'page=0']) {
      const bad = await request(`${BASE}/messages?${q}`, { headers: member }, { env })
      expect(bad.status).toBe(400)
      expect(await bad.json()).toMatchObject({ statusCode: 400, code: 'validation_failed' })
    }
  })

  it('one message: the id shape, then the row, then the whole shape', async () => {
    const bad = await request(`${BASE}/messages/nope`, { headers: member }, { env })
    expect(bad.status).toBe(404)
    expect(await bad.json()).toEqual(badId)
    const missing = await request(`${BASE}/messages/${MISSING}`, { headers: member }, { env })
    expect(missing.status).toBe(404)
    expect(await missing.json()).toEqual({
      error: 'Message not found',
      statusCode: 404,
      code: 'inbox_message_not_found',
    })
    const body = await json<Record<string, unknown>>(
      await request(`${BASE}/messages/${older.id}`, { headers: member }, { env })
    )
    expect(Object.keys(body).slice(16)).toEqual([
      'messageIdHeader',
      'auth',
      'textBody',
      'hasHtmlBody',
      'confirmation',
      'error',
      'attachments',
      'parent',
      'forwardedMessages',
    ])
    expect(body).toMatchObject({
      auth: { spf: null, dkim: null, dmarc: null },
      textBody: 'hello',
      hasHtmlBody: true,
      confirmation: null,
      parent: null,
      forwardedMessages: [],
    })
    expect(body.attachments).toEqual([
      {
        id: attachmentId,
        filename: 'a"b.pdf',
        contentType: 'application/pdf',
        size: 3,
        sha256: 'x',
        inline: false,
        expandedMessageId: null,
      },
      expect.objectContaining({ id: missingAttachmentId }),
    ])
  })

  it('downloads: the id, the row, then the object; always an attachment', async () => {
    const get = (path: string) => request(`${BASE}${path}`, { headers: member }, { env })
    for (const path of ['/messages/nope/raw', '/messages/nope/html', '/attachments/nope']) {
      const res = await get(path)
      expect(res.status).toBe(404)
      expect(await res.json()).toEqual(badId)
    }
    expect(await (await get(`/messages/${MISSING}/raw`)).json()).toMatchObject({
      code: 'inbox_message_not_found',
    })
    expect(await (await get(`/attachments/${MISSING}`)).json()).toEqual({
      error: 'Attachment not found',
      statusCode: 404,
      code: 'inbox_attachment_not_found',
    })
    expect(await (await get(`/messages/${newer.id}/raw`)).json()).toEqual({
      error: 'The raw message is missing',
      statusCode: 404,
      code: 'inbox_raw_missing',
    })
    expect(await (await get(`/messages/${failed.id}/html`)).json()).toEqual({
      error: 'This message has no HTML body',
      statusCode: 404,
      code: 'inbox_html_missing',
    })
    expect(await (await get(`/messages/${newer.id}/html`)).json()).toEqual({
      error: 'The HTML body is missing',
      statusCode: 404,
      code: 'inbox_html_missing',
    })
    expect(await (await get(`/attachments/${missingAttachmentId}`)).json()).toEqual({
      error: 'The attachment is missing',
      statusCode: 404,
      code: 'inbox_attachment_missing',
    })

    const headers = (res: Response) => ({
      type: res.headers.get('content-type'),
      disposition: res.headers.get('content-disposition'),
      nosniff: res.headers.get('x-content-type-options'),
      cache: res.headers.get('cache-control'),
      length: res.headers.get('content-length'),
    })
    const raw = await get(`/messages/${older.id}/raw`)
    expect(raw.status).toBe(200)
    expect(headers(raw)).toEqual({
      type: 'message/rfc822',
      disposition: `attachment; filename="${older.id}.eml"`,
      nosniff: 'nosniff',
      cache: 'private, no-store',
      length: '11',
    })
    expect(await raw.text()).toBe('raw message')
    const html = await get(`/messages/${older.id}/html`)
    expect(headers(html)).toEqual({
      type: 'text/html; charset=utf-8',
      disposition: `attachment; filename="${older.id}.html"`,
      nosniff: 'nosniff',
      cache: 'private, no-store',
      length: '9',
    })
    const file = await get(`/attachments/${attachmentId}`)
    expect(headers(file)).toEqual({
      type: 'application/pdf',
      disposition: 'attachment; filename="ab.pdf"',
      nosniff: 'nosniff',
      cache: 'private, no-store',
      length: '3',
    })
    expect(await file.text()).toBe('PDF')
  })

  it('reprocess: the role, the id, the row, then 202 with the queued parse', async () => {
    const post = (cookie: Record<string, string>, id: string) =>
      request(`${BASE}/messages/${id}/reprocess`, { method: 'POST', headers: cookie }, { env })
    const denied = await post(member, 'nope')
    expect(denied.status).toBe(403)
    expect(await denied.json()).toEqual(forbidden('update', 'InboxMessage'))
    expect(await (await post(owner, 'nope')).json()).toEqual(badId)
    expect((await post(owner, MISSING)).status).toBe(404)
    const before = stubs(env).queue.messages.length
    const res = await post(owner, failed.id)
    expect(res.status).toBe(202)
    const body = await json<{ jobId: string; type: string }>(res)
    expect(Object.keys(body)).toEqual(['jobId', 'type'])
    expect(body.type).toBe('inbox.parse')
    expect(
      stubs(env)
        .queue.messages.slice(before)
        .map(m => m.body)
    ).toEqual([
      expect.objectContaining({
        type: 'inbox.parse',
        payload: { tenantId, messageId: failed.id },
      }),
    ])
  })

  it('delete: the role, the id, the row; 204, the objects gone, the activity, then 404', async () => {
    const del = (cookie: Record<string, string>, id: string) =>
      request(`${BASE}/messages/${id}`, { method: 'DELETE', headers: cookie }, { env })
    const denied = await del(member, 'nope')
    expect(denied.status).toBe(403)
    expect(await denied.json()).toEqual(forbidden('delete', 'InboxMessage'))
    expect(await (await del(owner, 'nope')).json()).toEqual(badId)
    const res = await del(owner, older.id)
    expect(res.status).toBe(204)
    expect(await res.text()).toBe('')
    const left = await stubs(env).files.list({ prefix: `${prefix(older.id)}/` })
    expect(left.objects).toEqual([])
    expect(
      await db
        .select()
        .from(inboxAttachments)
        .where(
          and(eq(inboxAttachments.tenantId, tenantId), eq(inboxAttachments.messageId, older.id))
        )
    ).toEqual([])
    const [activity] = await activities('inbox.message.deleted')
    expect(activity).toMatchObject({
      userId: ownerId,
      subjectType: 'InboxMessage',
      subjectId: older.id,
      metadata: { fromAddress: 'receipts@stripe.com' },
    })
    const again = await del(owner, older.id)
    expect(again.status).toBe(404)
    expect(await again.json()).toEqual({
      error: 'Message not found',
      statusCode: 404,
      code: 'inbox_message_not_found',
    })
  })
})
