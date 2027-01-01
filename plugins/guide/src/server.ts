/**
 * `guide` — the SERVER entry (D31): an in-app user guide about the app itself.
 *
 * Read this file and you have the whole engine: the `guide.sync` job and its daily cron task that
 * index the bundle as PLATFORM documents, the "Ask the Guide" prompt, the `search_guide` tool for
 * every agent run, the platform sources the kit's own `search_knowledge` also covers, and a
 * structural provider for the `global-search` plugin. The `/api/guide` routes are the app's
 * scaffold (`apps/web/src/plugins/guide/api/routes.ts`), attached by its assembly.
 *
 * The bundle is the app's (`@/host/guide/guide.generated.json`, the host file `guide-build.mjs`
 * writes): the assembly hands `guideEngine` a function that loads it on first use, so the engine
 * never imports the app and start-up never reads the guide. No table, no grants: the guide is the same for every organisation and every member may
 * read it.
 */

import { toolCtx } from '@rocketflare/kit-sdk/ai'
import type { ServerPlugin } from '@rocketflare/kit-sdk/plugin-types'
import {
  GUIDE_PROMPT_KEY,
  GUIDE_SYNC_JOB,
  guideShared,
  guideSourcesFor,
  type LoadGuide,
} from './contracts/index'
import { guidePrompt } from './prompts'
import { guideGlobalSearchProvider } from './services/global-search'
import { GUIDE_CRON, guideSyncHandler, guideSyncTask } from './services/sync'
import { searchGuideTool } from './services/tools'

/** The engine's unit over the guide this deployment ships. */
export function guideEngine(load: LoadGuide) {
  return {
    shared: guideShared,
    jobHandlers: { [GUIDE_SYNC_JOB]: guideSyncHandler(load) },
    scheduledTasks: { [GUIDE_CRON]: [guideSyncTask] },
    prompts: { [GUIDE_PROMPT_KEY]: guidePrompt },
    /**
     * The kit's `search_knowledge` (chat and every agent run) also searches the guide, for the
     * reader's audience. `scope.bypass` is the kit's admin-level check (`seesAllRows`).
     */
    knowledgeSources: scope => guideSourcesFor(scope.bypass),
    tools: raw => {
      const ctx = toolCtx(raw)
      return [searchGuideTool(ctx, { isAdmin: ctx.scope.bypass, load })]
    },
    extensions: { 'global-search.providers': [guideGlobalSearchProvider(load)] },
  } satisfies ServerPlugin<typeof guideShared>
}
