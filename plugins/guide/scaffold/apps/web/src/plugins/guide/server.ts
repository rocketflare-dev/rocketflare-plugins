/**
 * `guide` — the SERVER ASSEMBLY (`plugin.json` `scaffold.assembly.server`): the engine (the
 * package's `./server`, which names no routes) over this app's guide, with the scaffold's routes
 * attached by `withRoutes`. The server barrel imports this file. It is scaffold: an app may change
 * what it attaches here, and the engine never imports it back.
 *
 * The guide itself is the app's: `@/host/guide/content.generated` (a host file the plugin seeded,
 * rebuilt from `docs/guide/` by `node .claude/skills/guide/scripts/guide-build.mjs`). This file is
 * the one place it enters the plugin.
 */
import { withRoutes } from '@rocketflare/kit-sdk/assembly'
import { GUIDE_API_ROOT } from '@rocketflare/plugin-guide/contracts'
import { guideEngine } from '@rocketflare/plugin-guide/server'
import { GUIDE_BUNDLE } from '@/host/guide/content.generated'
import { guideRouter } from './api/routes'

export const guideServer = withRoutes(guideEngine(GUIDE_BUNDLE), {
  /** A getter, so the router is built on first use. */
  get mounts() {
    return [[GUIDE_API_ROOT, guideRouter(GUIDE_BUNDLE)]] as const
  },
})
