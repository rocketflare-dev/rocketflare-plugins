/**
 * `/api/analytics` (D19, D31): dashboard pages, notebooks, templates and fact-table status.
 *   GET    /pages            every member; ensures the tenant's template pages exist, then lists
 *                            only the ones this reader may SEE (D29 — template pages are
 *                            tenant-wide, so nothing changes until somebody restricts a page)
 *   POST   /pages            manage Dashboard (admin+) — user-created page, slug from the name
 *   GET    /pages/:id        every member
 *   PATCH  /pages/:id        manage Dashboard — name / description / config / order / isDefault
 *   DELETE /pages/:id        manage Dashboard — user-created pages only (template pages would be
 *                            re-created by the next list, so deleting one is refused: 403 `template_page`)
 *   POST   /pages/:id/reset  manage Dashboard — template pages back to their template
 *   GET    /templates        every member — `{ key, name, description }[]`
 *   POST   /templates/recreate  manage Dashboard — create missing + reset existing template pages
 *   PUT    /pages/:id/visibility  manage Dashboard — tenant-wide or a set of groups
 *   GET    /notebooks        every member — the notebooks this reader may SEE (their own, shared
 *                            with them, or every one for admin+); a new notebook is its author's
 *   POST   /notebooks        every member — an empty notebook, authored by the caller, 201
 *   GET    /notebooks/:id    whoever may see it
 *   PATCH  /notebooks/:id    its author or manage Dashboard — title / config (autosave)
 *   PUT    /notebooks/:id/visibility  its author or manage Dashboard — tenant-wide or groups
 *   DELETE /notebooks/:id    its author or manage Dashboard, 204
 *   GET    /facts/status     admin+ — fact-table freshness
 *   POST   /facts/refresh    admin+ — enqueue a rebuild of THIS organisation's fact tables, 202
 *
 * **Thin, as the kit's own routes are**: each handler validates, calls ONE service in
 * `../../services/pages.ts` (or `notebooks.ts`) with the request context whole and the RAW path id, and answers. It
 * guards nothing itself — the action, the id's shape, the tenant, the template rule, the activity
 * row and the nudge are the service's — so an app that rewrites this file (it is scaffold: the
 * plugin's manifest hands it to the app as an example) cannot drop a check. It reaches the
 * services through the package's entry for its scaffold (`@rocketflare/plugin-analytics/public`),
 * never past it.
 *
 * A plugin route is a kit route in every respect — `createRouter()`, `validate()` with a contract
 * from the package's `./contracts`, typed errors rather than hand-rolled JSON. What differs is
 * only where it is REGISTERED (`withRoutes` in the assembly, `../../server.ts`) and how it reaches
 * the kit: `requestCtx(c)`. The cube data behind a page is served by `/cubejs-api`, the engine's
 * own router (the package's `src/cubes/api.ts`).
 */

import {
  type SetVisibilityRequest,
  setVisibilityRequestSchema,
} from '@rocketflare/kit-contracts/org/groups'
import type { RequestCtx } from '@rocketflare/kit-sdk/http'
import { createRouter, requestCtx, validate } from '@rocketflare/kit-sdk/http'
import {
  type CreateAnalyticsNotebookRequest,
  type CreateAnalyticsPageRequest,
  createAnalyticsNotebookRequestSchema,
  createAnalyticsPageRequestSchema,
  type UpdateAnalyticsNotebookRequest,
  type UpdateAnalyticsPageRequest,
  updateAnalyticsNotebookRequestSchema,
  updateAnalyticsPageRequestSchema,
} from '@rocketflare/plugin-analytics/contracts'
import {
  analyticsFactStatusAs,
  createAnalyticsNotebookAs,
  createAnalyticsPageAs,
  deleteAnalyticsNotebookAs,
  deleteAnalyticsPageAs,
  getAnalyticsNotebookAs,
  getAnalyticsPageAs,
  listAnalyticsNotebooksAs,
  listAnalyticsPagesAs,
  listAnalyticsTemplatesAs,
  recreateAnalyticsTemplatesAs,
  refreshAnalyticsFactsAs,
  resetAnalyticsPageAs,
  setAnalyticsNotebookVisibilityAs,
  setAnalyticsPageVisibilityAs,
  updateAnalyticsNotebookAs,
  updateAnalyticsPageAs,
} from '@rocketflare/plugin-analytics/public'

export const analyticsPagesRouter = createRouter()

// ---- Pages ------------------------------------------------------------------------------------

analyticsPagesRouter.get('/pages', async c => c.json(await listAnalyticsPagesAs(requestCtx(c))))

analyticsPagesRouter.post('/pages', validate('json', createAnalyticsPageRequestSchema), async c => {
  const ctx: RequestCtx = requestCtx(c)
  return c.json(
    await createAnalyticsPageAs(ctx, ctx.valid<CreateAnalyticsPageRequest>('json')),
    201
  )
})

analyticsPagesRouter.get('/pages/:id', async c =>
  c.json(await getAnalyticsPageAs(requestCtx(c), c.req.param('id')))
)

analyticsPagesRouter.put(
  '/pages/:id/visibility',
  validate('json', setVisibilityRequestSchema),
  async c => {
    const ctx: RequestCtx = requestCtx(c)
    const body = ctx.valid<SetVisibilityRequest>('json')
    return c.json(await setAnalyticsPageVisibilityAs(ctx, c.req.param('id'), body))
  }
)

analyticsPagesRouter.patch(
  '/pages/:id',
  validate('json', updateAnalyticsPageRequestSchema),
  async c => {
    const ctx: RequestCtx = requestCtx(c)
    const patch = ctx.valid<UpdateAnalyticsPageRequest>('json')
    return c.json(await updateAnalyticsPageAs(ctx, c.req.param('id'), patch))
  }
)

analyticsPagesRouter.delete('/pages/:id', async c => {
  await deleteAnalyticsPageAs(requestCtx(c), c.req.param('id'))
  return c.body(null, 204)
})

analyticsPagesRouter.post('/pages/:id/reset', async c =>
  c.json(await resetAnalyticsPageAs(requestCtx(c), c.req.param('id')))
)

// ---- Notebooks --------------------------------------------------------------------------------

analyticsPagesRouter.get('/notebooks', async c =>
  c.json(await listAnalyticsNotebooksAs(requestCtx(c)))
)

analyticsPagesRouter.post(
  '/notebooks',
  validate('json', createAnalyticsNotebookRequestSchema),
  async c => {
    const ctx: RequestCtx = requestCtx(c)
    return c.json(
      await createAnalyticsNotebookAs(ctx, ctx.valid<CreateAnalyticsNotebookRequest>('json')),
      201
    )
  }
)

analyticsPagesRouter.get('/notebooks/:id', async c =>
  c.json(await getAnalyticsNotebookAs(requestCtx(c), c.req.param('id')))
)

analyticsPagesRouter.patch(
  '/notebooks/:id',
  validate('json', updateAnalyticsNotebookRequestSchema),
  async c => {
    const ctx: RequestCtx = requestCtx(c)
    const patch = ctx.valid<UpdateAnalyticsNotebookRequest>('json')
    return c.json(await updateAnalyticsNotebookAs(ctx, c.req.param('id'), patch))
  }
)

analyticsPagesRouter.put(
  '/notebooks/:id/visibility',
  validate('json', setVisibilityRequestSchema),
  async c => {
    const ctx: RequestCtx = requestCtx(c)
    const body = ctx.valid<SetVisibilityRequest>('json')
    return c.json(await setAnalyticsNotebookVisibilityAs(ctx, c.req.param('id'), body))
  }
)

analyticsPagesRouter.delete('/notebooks/:id', async c => {
  await deleteAnalyticsNotebookAs(requestCtx(c), c.req.param('id'))
  return c.body(null, 204)
})

// ---- Templates --------------------------------------------------------------------------------

analyticsPagesRouter.get('/templates', c => c.json(listAnalyticsTemplatesAs(requestCtx(c))))

analyticsPagesRouter.post('/templates/recreate', async c =>
  c.json(await recreateAnalyticsTemplatesAs(requestCtx(c)))
)

// ---- Fact tables ------------------------------------------------------------------------------

analyticsPagesRouter.get('/facts/status', async c =>
  c.json(await analyticsFactStatusAs(requestCtx(c)))
)

/**
 * Rebuild this organisation's fact tables now, out of band. It ENQUEUES; the `:15` cron is still
 * the normal path. What `rocketflare analytics refresh-facts` calls.
 */
analyticsPagesRouter.post('/facts/refresh', async c => {
  const job = await refreshAnalyticsFactsAs(requestCtx(c))
  return c.json({ jobId: job.id, type: job.type, enqueuedAt: job.enqueuedAt }, 202)
})
