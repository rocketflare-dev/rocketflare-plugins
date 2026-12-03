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
 * outside the reader's view are the service's (`../services/reader.ts`), so an app that rewrites
 * this file cannot widen what a member reads. It reaches the services through the plugin's entry
 * for its scaffold (`../public.ts`).
 *
 * - **Nothing tenant-specific enters the chat.** The screen hint is a ROUTE the server maps to a
 *   page through the config's `screens`; the route itself never reaches the model.
 * - **Stateless.** An answer stores nothing but its usage row and its trace.
 */
import {
  type AskGuideRequest,
  askGuideSchema,
  guidePageQuerySchema,
  guideSearchQuerySchema,
} from '@rocketflare/shared/plugins/guide/index'
import type { z } from 'zod'
import { createRouter, type RequestCtx, requestCtx, streamChat, validate } from '@/plugins/api'
import { askGuideAs, getGuidePageAs, getGuideTocAs, searchGuideAs } from '../public'

/**
 * Built on first use, not at module scope: `@/plugins/api` can still be loading when the server
 * barrel imports this file, and a module-scope `createRouter()` would then be undefined.
 */
let router: ReturnType<typeof createRouter> | null = null
export function guideRouter(): ReturnType<typeof createRouter> {
  router ??= buildGuideRouter()
  return router
}

function buildGuideRouter(): ReturnType<typeof createRouter> {
  const guideRouter = createRouter()

  guideRouter.get('/toc', async c => c.json(await getGuideTocAs(requestCtx(c))))

  guideRouter.get('/page', validate('query', guidePageQuerySchema), async c => {
    const ctx: RequestCtx = requestCtx(c)
    const { path } = ctx.valid<z.infer<typeof guidePageQuerySchema>>('query')
    return c.json(await getGuidePageAs(ctx, path))
  })

  guideRouter.get('/search', validate('query', guideSearchQuerySchema), async c => {
    const ctx: RequestCtx = requestCtx(c)
    const { q } = ctx.valid<z.infer<typeof guideSearchQuerySchema>>('query')
    return c.json(await searchGuideAs(ctx, q, c.req.raw.signal))
  })

  guideRouter.post('/ask', validate('json', askGuideSchema), async c => {
    const ctx: RequestCtx = requestCtx(c)
    return streamChat(c, await askGuideAs(ctx, ctx.valid<AskGuideRequest>('json')))
  })

  return guideRouter
}
