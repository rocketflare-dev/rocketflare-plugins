/**
 * `freeagent` — the SERVER ASSEMBLY (`plugin.json` `scaffold.assembly.server`), written by
 * `pnpm plugin convert`: the engine's unit (the package's `./server`, which names no
 * routes) with the scaffold's routes attached by `withRoutes`. The server barrel
 * imports this file. It is scaffold: an app may change what it attaches here, and the engine
 * never imports it back.
 *
 * The public OAuth callback (`/api/hooks/freeagent`) is the engine's own mount: FreeAgent redirects
 * to the path the engine registers, so it is not attached here.
 */
import { withRoutes } from '@rocketflare/kit-sdk/assembly'
import { freeagentEngine } from '@rocketflare/plugin-freeagent/server'
import { freeagentRouter } from './api/routes'

export const freeagentServer = withRoutes(freeagentEngine, {
  mounts: [['/api/freeagent', freeagentRouter]],
})
