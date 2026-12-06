/**
 * What `/api/inbox` does, so its routes stay thin: each handler validates, calls ONE of these with
 * the request context whole (and the RAW path id), and answers.
 *
 * Each takes `RequestCtx` WHOLE (never a `Pick` of it) and asserts its own action before it touches
 * a row, so a route rewritten in an app cannot drop the check. The order inside is the kit's: the
 * role first, then the id's shape, then the row, then its stored object — a 403 before a 404 never
 * says a message exists. The body or query was validated by the route's `validate()` before any of
 * this runs, as it always was. Every read filters by the session's tenant.
 *
 * Downloads are always `Content-Disposition: attachment` with `X-Content-Type-Options: nosniff`:
 * these are bytes a stranger chose, and rendering them on this origin would hand that stranger a
 * page with the user's cookies. The HTML body in particular is served as an attachment, never
 * inline. The download services answer the `Response` itself, so no route can serve one inline.
 */

import { isUniqueViolation } from '@rocketflare/kit-sdk/db'
import { recordActivityAs } from '@rocketflare/kit-sdk/events'
import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import { and, count, desc, eq, inArray, type SQL } from 'drizzle-orm'
import {
  INBOX_MESSAGE_SUBJECT,
  INBOX_MESSAGES_ENTITY,
  INBOX_PARSE_JOB,
  INBOX_SETTINGS_ENTITY,
  INBOX_SETTINGS_SUBJECT,
  type InboxAttachment,
  type InboxAuth,
  type InboxConfirmation,
  type InboxMessage,
  type InboxMessageLink,
  type InboxMessageListQuery,
  type InboxMessageSummary,
  type InboxSettings,
  type UpdateInboxSettings,
} from '../contracts/index'
import { type InboxMessageRow, inboxAttachments, inboxMessages } from '../schema'
import { forgetMessage } from './knowledge'
import { messagePrefix } from './receive'
import { LocalPartHeldError, loadSettings, saveSettings, toSettings } from './settings'

// ---- settings -----------------------------------------------------------------------------------

/** The organisation's inbox settings, or the defaults before anything is saved. */
export async function inboxSettingsAs(ctx: RequestCtx): Promise<InboxSettings> {
  ctx.guard('read', INBOX_SETTINGS_SUBJECT)
  return toSettings(await loadSettings(ctx.db, ctx.tenantId))
}

/**
 * Save the settings: an address is required to turn the inbox on, and one another organisation
 * holds is a 409, never a raw unique violation. Records what changed (the count of senders, not the
 * list).
 */
export async function updateInboxSettingsAs(
  ctx: RequestCtx,
  body: UpdateInboxSettings
): Promise<InboxSettings> {
  ctx.guard('manage', INBOX_SETTINGS_SUBJECT)
  const existing = await loadSettings(ctx.db, ctx.tenantId)
  const localPart = body.localPart ?? existing?.localPart ?? null
  if ((body.enabled ?? existing?.enabled) && !localPart) {
    ctx.badRequest('Choose an address before turning the inbox on', 'inbox_local_part_required')
  }
  let row: Awaited<ReturnType<typeof saveSettings>>
  try {
    row = await saveSettings(ctx.db, ctx.tenantId, ctx.userId, body)
  } catch (err) {
    if (isUniqueViolation(err) || err instanceof LocalPartHeldError) {
      ctx.conflict('That address is already taken', 'inbox_local_part_taken')
    }
    throw err
  }
  ctx.defer(() =>
    recordActivityAs(
      ctx.db,
      {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        type: 'inbox.settings.updated',
        subjectType: INBOX_SETTINGS_SUBJECT,
        subjectId: row.id,
        metadata: {
          enabled: row.enabled,
          localPart: row.localPart,
          allowedSenders: row.allowedSenders.length,
        },
      },
      ctx.actor
    )
  )
  ctx.nudge(INBOX_SETTINGS_ENTITY)
  return toSettings(row)
}

// ---- messages -----------------------------------------------------------------------------------

/** A page of the organisation's messages, newest first. */
export async function listInboxMessagesAs(ctx: RequestCtx, query: InboxMessageListQuery) {
  ctx.guard('read', INBOX_MESSAGE_SUBJECT)
  const filters: SQL[] = [eq(inboxMessages.tenantId, ctx.tenantId)]
  if (query.status) filters.push(eq(inboxMessages.status, query.status))
  if (query.kind) filters.push(eq(inboxMessages.kind, query.kind))
  const where = and(...filters)
  const [rows, totals] = await Promise.all([
    ctx.db
      .select()
      .from(inboxMessages)
      .where(where)
      .orderBy(desc(inboxMessages.receivedAt))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize),
    ctx.db.select({ total: count() }).from(inboxMessages).where(where),
  ])
  return ctx.page(rows.map(toSummary), totals[0]?.total ?? 0, query)
}

/** One message: its parsed body, attachments, and the messages it links to. */
export async function inboxMessageAs(ctx: RequestCtx, rawId: string): Promise<InboxMessage> {
  ctx.guard('read', INBOX_MESSAGE_SUBJECT)
  const row = await loadMessage(ctx, uuid(ctx, rawId))
  const attachments = await ctx.db
    .select()
    .from(inboxAttachments)
    .where(and(eq(inboxAttachments.tenantId, ctx.tenantId), eq(inboxAttachments.messageId, row.id)))
    // One message's attachments are written in one transaction, so `createdAt` ties: the filename,
    // then the id, keep the order stable from one read to the next.
    .orderBy(inboxAttachments.createdAt, inboxAttachments.filename, inboxAttachments.id)
  const forwardedIds = [
    ...new Set(attachments.flatMap(a => (a.expandedMessageId ? [a.expandedMessageId] : []))),
  ]
  const [parent, forwardedMessages] = await Promise.all([
    row.parentMessageId ? loadLinks(ctx, [row.parentMessageId]) : Promise.resolve([]),
    loadLinks(ctx, forwardedIds),
  ])
  return {
    ...toSummary(row),
    messageIdHeader: row.messageIdHeader,
    auth: { spf: null, dkim: null, dmarc: null, ...(row.auth as Partial<InboxAuth>) },
    textBody: row.textBody,
    hasHtmlBody: row.htmlKey !== null,
    confirmation: (row.confirmation as InboxConfirmation | null) ?? null,
    error: row.error,
    attachments: attachments.map(
      (a): InboxAttachment => ({
        id: a.id,
        filename: a.filename,
        contentType: a.contentType,
        size: a.size,
        sha256: a.sha256,
        inline: a.inline,
        expandedMessageId: a.expandedMessageId,
      })
    ),
    parent: parent[0] ?? null,
    forwardedMessages,
  }
}

/** The message as it arrived, an `.eml` download. */
export async function inboxMessageRawAs(ctx: RequestCtx, rawId: string): Promise<Response> {
  ctx.guard('read', INBOX_MESSAGE_SUBJECT)
  const row = await loadMessage(ctx, uuid(ctx, rawId))
  const object = await ctx.storage().get(row.rawKey)
  if (!object) ctx.notFound('The raw message is missing', 'inbox_raw_missing')
  return download(object.body, 'message/rfc822', `${row.id}.eml`, object.size)
}

/** The message's HTML body, as a download — never rendered on this origin. */
export async function inboxMessageHtmlAs(ctx: RequestCtx, rawId: string): Promise<Response> {
  ctx.guard('read', INBOX_MESSAGE_SUBJECT)
  const row = await loadMessage(ctx, uuid(ctx, rawId))
  if (!row.htmlKey) ctx.notFound('This message has no HTML body', 'inbox_html_missing')
  const object = await ctx.storage().get(row.htmlKey)
  if (!object) ctx.notFound('The HTML body is missing', 'inbox_html_missing')
  return download(object.body, 'text/html; charset=utf-8', `${row.id}.html`, object.size)
}

/** One attachment's bytes, as a download. */
export async function inboxAttachmentAs(ctx: RequestCtx, rawId: string): Promise<Response> {
  ctx.guard('read', INBOX_MESSAGE_SUBJECT)
  const id = uuid(ctx, rawId)
  const [row] = await ctx.db
    .select()
    .from(inboxAttachments)
    .where(and(eq(inboxAttachments.tenantId, ctx.tenantId), eq(inboxAttachments.id, id)))
    .limit(1)
  if (!row) ctx.notFound('Attachment not found', 'inbox_attachment_not_found')
  const object = await ctx.storage().get(row.storageKey)
  if (!object) ctx.notFound('The attachment is missing', 'inbox_attachment_missing')
  return download(object.body, row.contentType, row.filename, object.size)
}

/** Parse the message again: enqueue `inbox.parse` and answer the job's envelope. */
export async function reprocessInboxMessageAs(
  ctx: RequestCtx,
  rawId: string
): Promise<{ jobId: string; type: typeof INBOX_PARSE_JOB }> {
  ctx.guard('update', INBOX_MESSAGE_SUBJECT)
  const row = await loadMessage(ctx, uuid(ctx, rawId))
  const job = await ctx.enqueue({
    type: INBOX_PARSE_JOB,
    payload: { tenantId: ctx.tenantId, messageId: row.id },
  })
  return { jobId: job.id, type: INBOX_PARSE_JOB }
}

/**
 * Delete a message: its knowledge documents, the row (attachments cascade), then its stored
 * objects. Records who did it.
 */
export async function deleteInboxMessageAs(ctx: RequestCtx, rawId: string): Promise<void> {
  ctx.guard('delete', INBOX_MESSAGE_SUBJECT)
  const row = await loadMessage(ctx, uuid(ctx, rawId))
  const attachmentIds = await ctx.db
    .select({ id: inboxAttachments.id })
    .from(inboxAttachments)
    .where(and(eq(inboxAttachments.tenantId, ctx.tenantId), eq(inboxAttachments.messageId, row.id)))
  // Knowledge first: its documents are found by these ids, which the cascade is about to remove.
  await forgetMessage(
    ctx,
    ctx.tenantId,
    row.id,
    attachmentIds.map(a => a.id)
  )
  await ctx.db
    .delete(inboxMessages)
    .where(and(eq(inboxMessages.tenantId, ctx.tenantId), eq(inboxMessages.id, row.id)))
  // The row is the truth; the objects follow. A failure here leaves orphans under the tenant's
  // prefix, which the tenant purge still removes.
  const storage = ctx.storage()
  const objects = await storage.list(`${messagePrefix(ctx.tenantId, row.id)}/`)
  if (objects.length > 0) await storage.deleteMany(objects.map(o => o.key))
  ctx.defer(() =>
    recordActivityAs(
      ctx.db,
      {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        type: 'inbox.message.deleted',
        subjectType: INBOX_MESSAGE_SUBJECT,
        subjectId: row.id,
        metadata: { fromAddress: row.fromAddress },
      },
      ctx.actor
    )
  )
  ctx.nudge(INBOX_MESSAGES_ENTITY, row.id)
}

// ---- helpers ------------------------------------------------------------------------------------

function toSummary(row: InboxMessageRow): InboxMessageSummary {
  return {
    id: row.id,
    status: row.status as InboxMessageSummary['status'],
    kind: row.kind as InboxMessageSummary['kind'],
    envelopeFrom: row.envelopeFrom,
    fromAddress: row.fromAddress,
    fromName: row.fromName,
    toAddress: row.toAddress,
    subaddress: row.subaddress,
    subject: row.subject,
    sentAt: row.sentAt,
    receivedAt: row.receivedAt,
    attachmentCount: row.attachmentCount,
    rawSize: row.rawSize,
    parentMessageId: row.parentMessageId,
    forwardedBy: row.forwardedBy,
    forwardedCount: row.forwardedCount,
  }
}

const linkColumns = {
  id: inboxMessages.id,
  subject: inboxMessages.subject,
  fromAddress: inboxMessages.fromAddress,
  fromName: inboxMessages.fromName,
}

/** The other messages one message links to — its wrapper, the emails split out of it. */
async function loadLinks(ctx: RequestCtx, ids: readonly string[]): Promise<InboxMessageLink[]> {
  if (ids.length === 0) return []
  const rows = await ctx.db
    .select(linkColumns)
    .from(inboxMessages)
    .where(and(eq(inboxMessages.tenantId, ctx.tenantId), inArray(inboxMessages.id, [...ids])))
  const byId = new Map(rows.map(r => [r.id, r]))
  return ids.flatMap(id => byId.get(id) ?? [])
}

function download(body: ReadableStream, contentType: string, filename: string, size?: number) {
  const headers = new Headers({
    'Content-Type': contentType,
    'Content-Disposition': `attachment; filename="${filename.replace(/"/g, '')}"`,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  })
  if (size !== undefined) headers.set('Content-Length', String(size))
  return new Response(body, { headers })
}

async function loadMessage(ctx: RequestCtx, id: string): Promise<InboxMessageRow> {
  const [row] = await ctx.db
    .select()
    .from(inboxMessages)
    .where(and(eq(inboxMessages.tenantId, ctx.tenantId), eq(inboxMessages.id, id)))
    .limit(1)
  return row ?? ctx.notFound('Message not found', 'inbox_message_not_found')
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * A raw path id that must be a UUID: anything else is the kit's own 404 for an `:id` (what
 * `ctx.uuid('id')` answers), never a database error — checked AFTER the role, as it always was.
 */
function uuid(ctx: RequestCtx, rawId: string): string {
  if (!UUID_RE.test(rawId)) ctx.notFound('Not found: id')
  return rawId
}
