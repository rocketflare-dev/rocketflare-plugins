/**
 * `inbox` — the UI entry (D31): one page (`/inbox`), one nav item, one settings tab. Pages are
 * `lazy()` in the UI mount (`./routes.ts`) so none of this rides in the main bundle.
 */
import { inboxShared } from '@rocketflare/shared/plugins/inbox/index'
import type { UiPlugin } from '@/plugins/api/ui-wiring'
import { inboxQueryKeys } from './query-keys'
// The pages are scaffold, reached through their one mount; everything else here is engine.
import { inboxNav, inboxRoutes, inboxSettingsTabs } from './routes'

export const inboxUi = {
  shared: inboxShared,
  routes: inboxRoutes,
  nav: inboxNav,
  settingsTabs: inboxSettingsTabs,
  queryKeys: inboxQueryKeys,
} satisfies UiPlugin<typeof inboxShared>
