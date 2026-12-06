/**
 * `/api/inbox` — settings, the message list, one message, its raw `.eml`, its HTML body, an
 * attachment's bytes, reprocess and delete.
 *
 * **Thin**: each handler validates, calls ONE service in `../services/requests.ts` with the request
 * context whole and the raw path id, and answers. It guards nothing itself — the action, the
 * tenant, the id's shape, the row, the activity and the nudges are the service's — so an app that
 * rewrites this file (it is scaffold: the plugin's manifest copies it into the app as an example)
 * cannot drop a check. It reaches the services through the plugin's entry for its scaffold
 * (`@rocketflare/plugin-inbox/public`), never past it.
 *
 * The download services answer the `Response` themselves, always as an attachment with `nosniff`:
 * these are bytes a stranger chose, and no route may serve them inline on this origin.
 */

import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import { createRouter, requestCtx, validate } from '@rocketflare/kit-sdk/http'
import {
  type InboxMessageListQuery,
  inboxMessageListQuerySchema,
  type UpdateInboxSettings,
  updateInboxSettingsSchema,
} from '@rocketflare/plugin-inbox/contracts'
import {
  deleteInboxMessageAs,
  inboxAttachmentAs,
  inboxMessageAs,
  inboxMessageHtmlAs,
  inboxMessageRawAs,
  inboxSettingsAs,
  listInboxMessagesAs,
  reprocessInboxMessageAs,
  updateInboxSettingsAs,
} from '@rocketflare/plugin-inbox/public'

export const inboxRouter = createRouter()

// ---- settings -----------------------------------------------------------------------------------

inboxRouter.get('/settings', async c => c.json(await inboxSettingsAs(requestCtx(c))))

inboxRouter.put('/settings', validate('json', updateInboxSettingsSchema), async c => {
  const ctx: RequestCtx = requestCtx(c)
  return c.json(await updateInboxSettingsAs(ctx, ctx.valid<UpdateInboxSettings>('json')))
})

// ---- messages -----------------------------------------------------------------------------------

inboxRouter.get('/messages', validate('query', inboxMessageListQuerySchema), async c => {
  const ctx: RequestCtx = requestCtx(c)
  return c.json(await listInboxMessagesAs(ctx, ctx.valid<InboxMessageListQuery>('query')))
})

inboxRouter.get('/messages/:id', async c =>
  c.json(await inboxMessageAs(requestCtx(c), c.req.param('id')))
)

inboxRouter.get('/messages/:id/raw', async c => inboxMessageRawAs(requestCtx(c), c.req.param('id')))

inboxRouter.get('/messages/:id/html', async c =>
  inboxMessageHtmlAs(requestCtx(c), c.req.param('id'))
)

inboxRouter.get('/attachments/:id', async c => inboxAttachmentAs(requestCtx(c), c.req.param('id')))

inboxRouter.post('/messages/:id/reprocess', async c =>
  c.json(await reprocessInboxMessageAs(requestCtx(c), c.req.param('id')), 202)
)

inboxRouter.delete('/messages/:id', async c => {
  await deleteInboxMessageAs(requestCtx(c), c.req.param('id'))
  return c.body(null, 204)
})
