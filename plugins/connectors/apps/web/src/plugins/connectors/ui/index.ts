/**
 * `connectors` — UI entry. **Ships in the main bundle**, so it wires and renders nothing: both pages
 * arrive through `lazy()` in the UI mount (`./routes.ts`), and the only host module imported is the
 * wiring half of the UI kit.
 *
 * Two surfaces:
 *
 * - Settings → **Connections**, for anyone who may `read Connector` (owner, admin, support): connect
 *   a provider, watch the sync, disconnect. Read-only without `manage`.
 * - **My calendar**, for every member while the flag is on: the events synced from THEIR mailbox.
 *   The server returns only their own rows whatever the page asks for.
 */
import { connectorsShared } from '@rocketflare/shared/plugins/connectors/index'
import type { UiPlugin } from '@/plugins/api/ui-wiring'
import { connectorsQueryKeys } from './query-keys'
// The pages are scaffold, reached through their one mount; everything else here is engine.
import { connectorsNav, connectorsRoutes, connectorsSettingsTabs } from './routes'

export { CONNECTORS_CALENDAR_GUARD } from './routes'

export const connectorsUi = {
  shared: connectorsShared,
  routes: connectorsRoutes,
  nav: connectorsNav,
  settingsTabs: connectorsSettingsTabs,
  queryKeys: connectorsQueryKeys,
} satisfies UiPlugin<typeof connectorsShared>
