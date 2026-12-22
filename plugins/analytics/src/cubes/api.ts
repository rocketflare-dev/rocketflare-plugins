/**
 * The drizzle-cube API (D19): `/cubejs-api/v1/{load,meta,sql,batch,dry-run}` and the notebook's
 * `/cubejs-api/v1/agent/chat`, served by one router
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
import { openChat } from '@rocketflare/kit-sdk/chat'
import { createRouter, rateLimit, requestCtx, validate } from '@rocketflare/kit-sdk/http'
import { type NotebookChatRequest, notebookChatRequestSchema } from '../contracts/index'
import { serveCubeApiAs } from '../services/cube-api'
import { NOTEBOOK_CHAT_UNIT_ID, streamNotebookChatAs } from '../services/notebook-chat'

export const cubeApiRouter = createRouter()

/**
 * The agentic notebook's chat (`../services/notebook-chat.ts`), at the path drizzle-cube's client
 * posts to. Before the catch-all, so the library's own router never sees it. The service guards,
 * then opens the model (`openChat`: access, budgets and model judged before a byte streams); the
 * rate limit is per person.
 */
cubeApiRouter.post(
  '/v1/agent/chat',
  rateLimit({ name: 'notebook-chat', limit: 20, window: 60 }),
  validate('json', notebookChatRequestSchema),
  async c => {
    const ctx = requestCtx(c)
    return streamNotebookChatAs(
      ctx,
      () => openChat(c, { unitId: NOTEBOOK_CHAT_UNIT_ID }),
      ctx.valid<NotebookChatRequest>('json')
    )
  }
)

cubeApiRouter.all('*', async c => serveCubeApiAs(requestCtx(c), c.req.raw))
