/**
 * `inbox` — the SERVER ASSEMBLY (`plugin.json` `scaffold.assembly.server`): the engine's unit (the
 * package's `./server`: the email handler, the parse job, the tools and the grants, but no routes)
 * with the authed `/api/inbox` routes attached by `withRoutes`. The server barrel imports this
 * file. It is scaffold: an app may change what it attaches here, and the engine never imports it.
 */
import { withRoutes } from '@rocketflare/kit-sdk/assembly'
import { inboxEngine } from '@rocketflare/plugin-inbox/server'
import { inboxRouter } from './api/routes'

export const inboxServer = withRoutes(inboxEngine, {
  mounts: [['/api/inbox', inboxRouter]],
})
