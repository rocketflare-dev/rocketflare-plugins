/**
 * Forget every message from one address in an organisation: its knowledge documents, its rows
 * (attachments cascade) and its stored objects. For another unit that must erase a person (a
 * contacts app honouring an erasure request); reached through `./gated`, behind the kill switch.
 *
 * "From" is the parsed `From:` address, or the envelope sender when the header named none; case
 * is ignored. A message that names the address only as its forwarder (`forwarded_by`), or carries
 * it inside a forward from someone else, stays: it is the forwarder's mail.
 *
 * Every read and delete is the named organisation's: another organisation's mail from the same
 * address is never touched. No ability check: the caller decided who may. Nothing is logged and no
 * activity row is written: what was erased must not be recorded with the address.
 *
 * Each message costs a few database calls and two storage calls, so a caller expecting a sender
 * with many messages runs this in a job, not a request.
 */
import type { PluginContext } from '@rocketflare/kit-sdk/types'
import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import { inboxAttachments, inboxMessages } from '../schema'
import { forgetMessage } from './knowledge'
import { messagePrefix } from './receive'

/** The organisation's object store, as a request's or a job's `storage()` returns it. */
export interface ForgetStorage {
  list(prefix: string): Promise<readonly { key: string }[]>
  deleteMany(keys: string[]): Promise<unknown>
}

/** Returns how many messages were forgotten. */
export async function forgetMessagesFrom(
  ctx: PluginContext,
  tenantId: string,
  address: string,
  storage: ForgetStorage
): Promise<number> {
  const from = address.trim().toLowerCase()
  if (!from) return 0
  const messages = await ctx.db
    .select({ id: inboxMessages.id })
    .from(inboxMessages)
    .where(
      and(
        eq(inboxMessages.tenantId, tenantId),
        or(
          sql`lower(${inboxMessages.fromAddress}) = ${from}`,
          and(
            isNull(inboxMessages.fromAddress),
            sql`lower(${inboxMessages.envelopeFrom}) = ${from}`
          )
        )
      )
    )
  if (messages.length === 0) return 0
  const ids = messages.map(m => m.id)
  const attachments = await ctx.db
    .select({ id: inboxAttachments.id, messageId: inboxAttachments.messageId })
    .from(inboxAttachments)
    .where(and(eq(inboxAttachments.tenantId, tenantId), inArray(inboxAttachments.messageId, ids)))
  // Knowledge first: its documents are found by these ids, which the delete is about to remove.
  for (const id of ids) {
    await forgetMessage(
      ctx,
      tenantId,
      id,
      attachments.filter(a => a.messageId === id).map(a => a.id)
    )
  }
  await ctx.db
    .delete(inboxMessages)
    .where(and(eq(inboxMessages.tenantId, tenantId), inArray(inboxMessages.id, ids)))
  // The rows are the truth; objects left by a failure here are still removed by the tenant purge.
  for (const id of ids) {
    const objects = await storage.list(`${messagePrefix(tenantId, id)}/`)
    if (objects.length > 0) await storage.deleteMany(objects.map(o => o.key))
  }
  return ids.length
}
