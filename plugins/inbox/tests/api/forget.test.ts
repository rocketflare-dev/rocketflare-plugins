/**
 * `forgetInboxMessagesFrom` on real Postgres and the in-memory object store: every message from one
 * address goes with its attachments, knowledge documents and stored objects, in the named
 * organisation only. Another organisation's mail from the same address, another sender's mail and
 * mail the address only forwarded stay. Nothing is logged or recorded with the address, and the
 * call refuses while inbox is off for the organisation.
 */
import { allTables } from '@rocketflare/kit-sdk/db'
import { ingestDocument } from '@rocketflare/kit-sdk/knowledge'
import {
  createTestEnv,
  createTestTenant,
  setupTestDatabase,
} from '@rocketflare/kit-testkit/integration'
import { makeJobCtx } from '@rocketflare/kit-testkit/unit'
import { and, eq, inArray, sql } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { INBOX_KNOWLEDGE_SOURCES } from '../../src/contracts/index'
import { inboxAttachments, inboxMessages } from '../../src/schema'
import { forgetInboxMessagesFrom } from '../../src/server'
import { messagePrefix } from '../../src/services/receive'

const db = setupTestDatabase()
const env = createTestEnv()
const PERSON = `erase-${crypto.randomUUID().slice(0, 8)}@example.test`

const logged: unknown[][] = []
const record =
  () =>
  (...args: unknown[]) =>
    void logged.push(args)
const ctx = makeJobCtx({
  db,
  env,
  logger: { debug: record(), info: record(), warn: record(), error: record() } as never,
})

let tenantId: string
let otherTenantId: string
/** Message ids by role. */
const ids = {} as Record<
  'fromPerson' | 'envelopeOnly' | 'otherSender' | 'forwardedByPerson' | 'otherOrg',
  string
>
let attachmentId: string

async function message(
  tenant: string,
  over: { fromAddress: string | null; envelopeFrom: string; forwardedBy?: string }
): Promise<string> {
  const id = crypto.randomUUID()
  const rawKey = `${messagePrefix(tenant, id)}/raw.eml`
  await db.insert(inboxMessages).values({
    id,
    tenantId: tenant,
    status: 'parsed',
    envelopeFrom: over.envelopeFrom,
    fromAddress: over.fromAddress,
    toAddress: 'inbox@example.test',
    subject: 'Hello',
    rawKey,
    rawSize: 5,
    forwardedBy: over.forwardedBy ?? null,
  })
  await ctx
    .storage()
    .put(rawKey, new TextEncoder().encode('raw'), { contentType: 'message/rfc822' })
  await ingestDocument(ctx, {
    tenantId: tenant,
    userId: null,
    source: INBOX_KNOWLEDGE_SOURCES.message,
    externalId: id,
    title: `Message ${id}`,
    text: 'A message body.',
  })
  return id
}

async function messagesLeft(list: string[]): Promise<string[]> {
  const rows = await db
    .select({ id: inboxMessages.id })
    .from(inboxMessages)
    .where(inArray(inboxMessages.id, list))
  return rows.map(r => r.id).sort()
}

async function documentsLeft(externalIds: string[]): Promise<string[]> {
  const { documents } = allTables(db)
  const rows = await db
    .select({ externalId: documents.externalId })
    .from(documents)
    .where(inArray(documents.externalId, externalIds))
  return rows.map(r => r.externalId ?? '').sort()
}

async function objectsLeft(tenant: string, id: string): Promise<number> {
  return (await ctx.storage().list(`${messagePrefix(tenant, id)}/`)).length
}

beforeAll(async () => {
  tenantId = (await createTestTenant(db)).id
  otherTenantId = (await createTestTenant(db)).id

  ids.fromPerson = await message(tenantId, {
    fromAddress: PERSON.toUpperCase(),
    envelopeFrom: 'bounce@mailer.example.test',
  })
  ids.envelopeOnly = await message(tenantId, { fromAddress: null, envelopeFrom: PERSON })
  ids.otherSender = await message(tenantId, {
    fromAddress: 'someone-else@example.test',
    envelopeFrom: 'someone-else@example.test',
  })
  ids.forwardedByPerson = await message(tenantId, {
    fromAddress: 'billing@vendor.example.test',
    envelopeFrom: PERSON,
    forwardedBy: PERSON,
  })
  ids.otherOrg = await message(otherTenantId, { fromAddress: PERSON, envelopeFrom: PERSON })

  // An attachment on the person's message: its row, its object and its knowledge document.
  attachmentId = crypto.randomUUID()
  const storageKey = `${messagePrefix(tenantId, ids.fromPerson)}/attachments/a.pdf`
  await db.insert(inboxAttachments).values({
    id: attachmentId,
    tenantId,
    messageId: ids.fromPerson,
    filename: 'a.pdf',
    contentType: 'application/pdf',
    size: 3,
    sha256: 'a'.repeat(64),
    storageKey,
  })
  await ctx
    .storage()
    .put(storageKey, new TextEncoder().encode('pdf'), { contentType: 'application/pdf' })
  await ingestDocument(ctx, {
    tenantId,
    userId: null,
    source: INBOX_KNOWLEDGE_SOURCES.attachment,
    externalId: attachmentId,
    title: 'a.pdf',
    text: 'An attachment.',
  })
})

describe('forgetInboxMessagesFrom', () => {
  it('refuses while inbox is off for the organisation, and forgets nothing', async () => {
    await db.execute(
      sql`insert into domain_settings (tenant_id, domain, enabled) values (${tenantId}, 'inbox', false)`
    )
    try {
      await expect(
        forgetInboxMessagesFrom(ctx, tenantId, PERSON, ctx.storage())
      ).rejects.toMatchObject({ statusCode: 404, code: 'domain_unavailable' })
    } finally {
      await db.execute(
        sql`delete from domain_settings where tenant_id = ${tenantId} and domain = 'inbox'`
      )
    }
    expect(await messagesLeft([ids.fromPerson])).toEqual([ids.fromPerson])
  })

  it('forgets nothing for a blank address', async () => {
    expect(await forgetInboxMessagesFrom(ctx, tenantId, '   ', ctx.storage())).toBe(0)
  })

  it("forgets the address's messages in this organisation: rows, attachments, knowledge, objects", async () => {
    const { activityEvents } = allTables(db)
    const activityBefore = await db
      .select({ id: activityEvents.id })
      .from(activityEvents)
      .where(eq(activityEvents.tenantId, tenantId))

    const forgotten = await forgetInboxMessagesFrom(
      ctx,
      tenantId,
      `  ${PERSON.replace('erase', 'ERASE')} `,
      ctx.storage()
    )
    expect(forgotten).toBe(2)

    const gone = [ids.fromPerson, ids.envelopeOnly]
    expect(await messagesLeft(gone)).toEqual([])
    expect(
      await db
        .select({ id: inboxAttachments.id })
        .from(inboxAttachments)
        .where(and(eq(inboxAttachments.tenantId, tenantId), eq(inboxAttachments.id, attachmentId)))
    ).toEqual([])
    expect(await documentsLeft([...gone, attachmentId])).toEqual([])
    for (const id of gone) expect(await objectsLeft(tenantId, id)).toBe(0)

    // Nothing was logged, and no activity row was written, by the erasure.
    expect(JSON.stringify(logged).toLowerCase()).not.toContain(PERSON)
    const activityAfter = await db
      .select({ id: activityEvents.id })
      .from(activityEvents)
      .where(eq(activityEvents.tenantId, tenantId))
    expect(activityAfter).toHaveLength(activityBefore.length)
  })

  it("leaves another sender's mail and mail the address only forwarded", async () => {
    const kept = [ids.otherSender, ids.forwardedByPerson]
    expect(await messagesLeft(kept)).toEqual([...kept].sort())
    expect(await documentsLeft(kept)).toEqual([...kept].sort())
    for (const id of kept) expect(await objectsLeft(tenantId, id)).toBe(1)
  })

  it("never touches another organisation's mail from the same address", async () => {
    expect(await messagesLeft([ids.otherOrg])).toEqual([ids.otherOrg])
    expect(await documentsLeft([ids.otherOrg])).toEqual([ids.otherOrg])
    expect(await objectsLeft(otherTenantId, ids.otherOrg)).toBe(1)
    // Asked for the other organisation, it forgets that one's message and nothing else.
    expect(await forgetInboxMessagesFrom(ctx, otherTenantId, PERSON, ctx.storage())).toBe(1)
    expect(await messagesLeft([ids.otherOrg])).toEqual([])
    expect(await messagesLeft([ids.otherSender, ids.forwardedByPerson])).toHaveLength(2)
  })
})
