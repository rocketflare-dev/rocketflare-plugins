/**
 * `guide` — the SERVER ASSEMBLY (`plugin.json` `scaffold.assembly.server`): the engine (the
 * package's `./server`, which names no routes) over this app's guide, with the scaffold's routes
 * attached by `withRoutes`. The server barrel imports this file. It is scaffold: an app may change
 * what it attaches here, and the engine never imports it back.
 *
 * The guide itself is the app's: `@/host/guide/guide.generated.json` (a host file the plugin seeded,
 * rebuilt from `docs/guide/` by `node .claude/skills/guide/scripts/guide-build.mjs`). This file is
 * the one place it enters the plugin. It is data: read on first use, never imported at start-up.
 */
import { withRoutes } from '@rocketflare/kit-sdk/assembly'
import { GUIDE_API_ROOT, type GuideBundle } from '@rocketflare/plugin-guide/contracts'
import { guideEngine } from '@rocketflare/plugin-guide/server'
import { guideRouter } from './api/routes'

let guide: Promise<GuideBundle> | undefined

/** The app's guide. TypeScript widens what JSON holds, and a config test holds the file to its type. */
function loadGuide(): Promise<GuideBundle> {
  guide ??= import('@/host/guide/guide.generated.json').then(
    file => file.default as unknown as GuideBundle
  )
  return guide
}

export const guideServer = withRoutes(guideEngine(loadGuide), {
  /** A getter, so the router is built on first use. */
  get mounts() {
    return [[GUIDE_API_ROOT, guideRouter(loadGuide)]] as const
  },
})
