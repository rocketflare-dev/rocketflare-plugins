/**
 * `connectors` — the SERVER ASSEMBLY (`plugin.json` `scaffold.assembly.server`), written by
 * `pnpm plugin convert`: the engine's unit (the package's `./server`, which names no
 * routes) with the scaffold's routes attached by `withRoutes`. The server barrel
 * imports this file. It is scaffold: an app may change what it attaches here, and the engine
 * never imports it back.
 *
 * It replaces the mount the engine imported before:
 * `apps/web/src/plugins/connectors/api/mount.ts`.
 */
import { withRoutes } from '@rocketflare/kit-sdk/assembly'
import { requireFeature } from '@rocketflare/kit-sdk/auth'
import { CONNECTORS_FLAG } from '@rocketflare/plugin-connectors/contracts'
import { connectorsEngine } from '@rocketflare/plugin-connectors/server'
import { connectorsHooksRouter } from './api/hooks'
import { connectorsRouter } from './api/routes'

export const connectorsServer = withRoutes(connectorsEngine, {
  mounts: [['/api/connectors', connectorsRouter, requireFeature(CONNECTORS_FLAG)]],
  /** `/api/hooks/<id>` is the only prefix a public mount may take — the kit's config test says so. */
  publicMounts: [['/api/hooks/connectors', connectorsHooksRouter]],
})
