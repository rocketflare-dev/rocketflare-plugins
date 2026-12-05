/**
 * `/api/web-knowledge` — the organisation's web-search settings.
 *
 *   GET  /settings          read WebSearchConfig    — the settings, `hasCredential` never the key
 *   PUT  /settings          manage WebSearchConfig  — partial update; seals a new key
 *   POST /settings/test     manage WebSearchConfig  — one live query, always 200 with a verdict
 *
 * **Thin**: each handler validates, calls ONE service with the request context whole, and answers.
 * The guard, the stored row, the update rules, the key and the activity row are the service's
 * (`../services/requests.ts`), so an app that rewrites this file cannot drop a check. It reaches
 * the services through the plugin's entry for its scaffold (`../public.ts`).
 */

import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import { createRouter, requestCtx, validate } from '@rocketflare/kit-sdk/http'
import {
  type TestWebSearchRequest,
  testWebSearchRequestSchema,
  type UpdateWebSearchSettings,
  updateWebSearchSettingsSchema,
} from '@rocketflare/plugin-web-knowledge/contracts'
import {
  getWebSearchSettingsAs,
  testWebSearchAs,
  updateWebSearchSettingsAs,
} from '@rocketflare/plugin-web-knowledge/public'

export const webKnowledgeRouter = createRouter()

webKnowledgeRouter.get('/settings', async c => c.json(await getWebSearchSettingsAs(requestCtx(c))))

webKnowledgeRouter.put('/settings', validate('json', updateWebSearchSettingsSchema), async c => {
  const ctx: RequestCtx = requestCtx(c)
  return c.json(await updateWebSearchSettingsAs(ctx, ctx.valid<UpdateWebSearchSettings>('json')))
})

webKnowledgeRouter.post('/settings/test', validate('json', testWebSearchRequestSchema), async c => {
  const ctx: RequestCtx = requestCtx(c)
  return c.json(await testWebSearchAs(ctx, ctx.valid<TestWebSearchRequest>('json')))
})
