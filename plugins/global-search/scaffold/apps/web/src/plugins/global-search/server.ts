/**
 * `global-search` — the SERVER ASSEMBLY (`plugin.json` `scaffold.assembly.server`), written by
 * `pnpm plugin convert`: the engine's unit (the package's `./server`, which names no
 * routes) with the scaffold's routes attached by `withRoutes`. The server barrel
 * imports this file. It is scaffold: an app may change what it attaches here, and the engine
 * never imports it back.
 *
 * It replaces the mount the engine imported before:
 * `apps/web/src/plugins/global-search/api/mount.ts`.
 */
import { withRoutes } from '@rocketflare/kit-sdk/assembly'
import { globalSearchEngine } from '@rocketflare/plugin-global-search/server'
import { globalSearchRouter } from './api/router'

export const globalSearchServer = withRoutes(globalSearchEngine, {
  mounts: [['/api/global-search', globalSearchRouter]],
})
