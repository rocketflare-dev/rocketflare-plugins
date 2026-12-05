/**
 * `/api/guide` — the user guide, for any signed-in member of the organisation (a session or an
 * API key; the mount sits behind the kit's auth like every authed mount, so no credential is 401).
 *
 *   GET  /toc            the pages this reader may see, in reading order (+ the index state, admins)
 *   GET  /page?path=     one page: markdown (facts resolved) + outline
 *   GET  /search?q=      semantic + keyword search over the guide, one hit per page section
 *   POST /ask            "Ask the Guide": AG-UI stream, ending with CUSTOM `guide.answer`
 *
 * **Thin**: each handler validates, calls ONE service with the request context whole, and answers.
 * The audience (`ctx.isAdmin`, never sent by the client), the index check and the 404 for a page
 * outside the reader's view are the service's (the package's `services/reader.ts`), so an app that
 * rewrites this file cannot widen what a member reads. It reaches the services through the
 * package's door for its scaffold (`@rocketflare/plugin-guide/public`), handing each the bundle the
 * assembly imports (`../server.ts`).
 *
 * - **Nothing tenant-specific enters the chat.** The screen hint is a ROUTE the server maps to a
 *   page through the config's `screens`; the route itself never reaches the model.
 * - **Stateless.** An answer stores nothing but its usage row and its trace.
 */

import { streamChat } from '@rocketflare/kit-sdk/chat'
import { createRouter, type RequestCtx, requestCtx, validate } from '@rocketflare/kit-sdk/http'
import {
  type AskGuideRequest,
  askGuideSchema,
  type GuideBundle,
  guidePageQuerySchema,
  guideSearchQuerySchema,
} from '@rocketflare/plugin-guide/contracts'
import {
  askGuideAs,
  getGuidePageAs,
  getGuideTocAs,
  searchGuideAs,
} from '@rocketflare/plugin-guide/public'
import type { z } from 'zod'

/** Built on first use (the assembly's `mounts` getter), once, over the app's bundle. */
let router: ReturnType<typeof createRouter> | null = null
export function guideRouter(bundle: GuideBundle): ReturnType<typeof createRouter> {
  router ??= buildGuideRouter(bundle)
  return router
}

function buildGuideRouter(bundle: GuideBundle): ReturnType<typeof createRouter> {
  const guideRouter = createRouter()

  guideRouter.get('/toc', async c => c.json(await getGuideTocAs(requestCtx(c), bundle)))

  guideRouter.get('/page', validate('query', guidePageQuerySchema), async c => {
    const ctx: RequestCtx = requestCtx(c)
    const { path } = ctx.valid<z.infer<typeof guidePageQuerySchema>>('query')
    return c.json(await getGuidePageAs(ctx, bundle, path))
  })

  guideRouter.get('/search', validate('query', guideSearchQuerySchema), async c => {
    const ctx: RequestCtx = requestCtx(c)
    const { q } = ctx.valid<z.infer<typeof guideSearchQuerySchema>>('query')
    return c.json(await searchGuideAs(ctx, bundle, q, c.req.raw.signal))
  })

  guideRouter.post('/ask', validate('json', askGuideSchema), async c => {
    const ctx: RequestCtx = requestCtx(c)
    return streamChat(c, await askGuideAs(ctx, bundle, ctx.valid<AskGuideRequest>('json')))
  })

  return guideRouter
}
