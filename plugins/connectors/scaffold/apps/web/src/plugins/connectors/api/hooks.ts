/**
 * `/api/hooks/connectors` — this plugin's PUBLIC mount (no `authMiddleware`).
 *
 *   GET /:provider/callback   the provider's admin-consent redirect lands here
 *
 * **Thin**: the handler hands the provider and the query to `completeConsentAs`
 * (`../services/consent-callback.ts`) and redirects wherever it answers. Everything that makes an
 * unauthenticated route safe is the service's — it trusts nothing the request says except the
 * signed `state`, re-reads that the admin who started the round trip may still finish it, and turns
 * every failure into a redirect to the settings page with an error code, never a stack.
 *
 * Phase 2 adds the change-notification receivers (Graph `validationToken`, Google channels) here,
 * beside it, for the same reason: a vendor's server calls them with no session at all.
 */
import { createRouter } from '@rocketflare/kit-sdk/http'
import { publicCtx } from '@rocketflare/kit-sdk/public'
import { completeConsentAs } from '@rocketflare/plugin-connectors/public'

export const connectorsHooksRouter = createRouter()

connectorsHooksRouter.get('/:provider/callback', async c => {
  const query = new URL(c.req.url).searchParams
  return c.redirect(await completeConsentAs(publicCtx(c), c.req.param('provider'), query), 302)
})
