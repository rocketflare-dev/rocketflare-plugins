/**
 * `/api/global-search` — search everything, the providers' metadata, and the re-ranker settings.
 *
 *   GET  /?q&kinds&limit      any member — every provider the reader may use, fused (and maybe
 *                             re-ranked); `degraded` names providers that did not answer
 *   GET  /providers           any member — those providers' ids, labels and kinds, for the UI
 *   GET  /settings            manage GlobalSearchConfig — the re-ranker settings, `hasCredential`
 *   PUT  /settings            manage GlobalSearchConfig — partial update; seals a new key
 *   POST /settings/test       manage GlobalSearchConfig — one live re-rank, always 200 with a verdict
 *
 * **Thin**: each handler validates, calls ONE service with the request context whole, and answers.
 * The guard, the providers the reader may use, the settings and the activity row are the
 * service's (`../services/requests.ts`), so an app that rewrites this file cannot drop a check. It
 * reaches the services through the plugin's entry for its scaffold (`../public.ts`). A bad provider
 * registration is a thrown `InvalidSearchProviderError` (a 500 and a log line naming the plugins) —
 * loud, by design.
 */

import type { AppRouter, RequestCtx } from '@rocketflare/kit-sdk/http'
import { createRouter, requestCtx, validate } from '@rocketflare/kit-sdk/http'
import {
  type GlobalSearchQuery,
  globalSearchQuerySchema,
  type TestRerankRequest,
  testRerankRequestSchema,
  type UpdateGlobalSearchSettings,
  updateGlobalSearchSettingsSchema,
} from '@rocketflare/plugin-global-search/contracts'
import {
  getGlobalSearchSettingsAs,
  listSearchProvidersAs,
  searchEverythingAs,
  testGlobalSearchRerankAs,
  updateGlobalSearchSettingsAs,
} from '@rocketflare/plugin-global-search/public'

function buildRouter(): AppRouter {
  const r = createRouter()

  r.get('/', validate('query', globalSearchQuerySchema), async c => {
    const ctx: RequestCtx = requestCtx(c)
    const query = ctx.valid<
      Required<Pick<GlobalSearchQuery, 'q' | 'limit'>> & { kinds?: string[] }
    >('query')
    return c.json(await searchEverythingAs(ctx, query))
  })

  r.get('/providers', async c => c.json(listSearchProvidersAs(requestCtx(c))))

  r.get('/settings', async c => c.json(await getGlobalSearchSettingsAs(requestCtx(c))))

  r.put('/settings', validate('json', updateGlobalSearchSettingsSchema), async c => {
    const ctx: RequestCtx = requestCtx(c)
    return c.json(
      await updateGlobalSearchSettingsAs(ctx, ctx.valid<UpdateGlobalSearchSettings>('json'))
    )
  })

  r.post('/settings/test', validate('json', testRerankRequestSchema), async c => {
    const ctx: RequestCtx = requestCtx(c)
    return c.json(await testGlobalSearchRerankAs(ctx, ctx.valid<TestRerankRequest>('json')))
  })

  return r
}

export const globalSearchRouter = buildRouter()
