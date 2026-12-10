/**
 * The drizzle-cube API (D19): `/cubejs-api/v1/{load,meta,sql,batch,dry-run}`, served by one router
 * mounted at `/cubejs-api` in `../server.ts` behind the kit's auth middleware. The mount is a
 * loader: this module, and drizzle-cube with it, is imported on the first request, so no module
 * Worker startup reaches may import it statically (`tests/config/analytics-startup.test.ts`).
 *
 * **Engine, not scaffold.** It is the plugin's own query surface — the one its cube tools answer
 * exactly as, the one its own dashboard components (`../ui/components/`) call, and the one whose
 * tenant scoping the plugin proves (`../tests/api/cube-isolation.test.ts`) — not an example an app
 * rewrites. So it lives beside the cubes, and `../server.ts` mounts it directly rather than through
 * the scaffold's mount.
 *
 * Thin all the same: the guard, the batch limit, the security context and the statement timeout
 * are `serveCubeApiAs`'s (`../services/cube-api.ts`). `requestCtx` resolves the same auth the
 * kit's own routes do, so 401 / 403 `no_tenant` come before any cube work.
 */
import { createRouter, requestCtx } from '@rocketflare/kit-sdk/http'
import { serveCubeApiAs } from '../services/cube-api'

export const cubeApiRouter = createRouter()

cubeApiRouter.all('*', async c => serveCubeApiAs(requestCtx(c), c.req.raw))
