/**
 * `freeagent` — the UI entry (D31): one page (`/freeagent`), one nav item, one settings tab. Pages
 * are `lazy()` in the UI mount (`./routes.ts`) so none of this rides in the main bundle; the route,
 * the nav item and the tab share one guard, so a link never points at a page its reader cannot open.
 */
import { freeagentShared } from '@rocketflare/shared/plugins/freeagent/index'
import type { UiPlugin } from '@/plugins/api/ui-wiring'
import { freeagentQueryKeys } from './query-keys'
// The pages are scaffold, reached through their one mount; everything else here is engine.
import { freeagentNav, freeagentRoutes, freeagentSettingsTabs } from './routes'

export const freeagentUi = {
  shared: freeagentShared,
  routes: freeagentRoutes,
  nav: freeagentNav,
  settingsTabs: freeagentSettingsTabs,
  queryKeys: freeagentQueryKeys,
} satisfies UiPlugin<typeof freeagentShared>
