/**
 * `/api/hooks/freeagent` — this plugin's PUBLIC mount (no `authMiddleware`), part of the ENGINE:
 * FreeAgent redirects to the path `redirectUri` registers, so the path is not the app's to change.
 *
 *   GET /callback   FreeAgent's approval redirect lands here with `code` and `state`
 *
 * **Thin**: the handler hands the query to `completeConnectAs` (`../services/oauth-callback.ts`)
 * and redirects wherever it answers. Everything that makes an unauthenticated route safe is the
 * service's: it trusts nothing but the signed `state` (a bad one is a 401 and nothing else),
 * re-reads that the admin who started the round trip may still finish it, and stores the tokens
 * sealed.
 */
import { createRouter } from '@rocketflare/kit-sdk/http'
import { publicCtx } from '@rocketflare/kit-sdk/public'
import { completeConnectAs } from '../services/oauth-callback'

export const freeagentHooksRouter = createRouter()

freeagentHooksRouter.get('/callback', async c =>
  c.redirect(await completeConnectAs(publicCtx(c), new URL(c.req.url).searchParams), 302)
)
