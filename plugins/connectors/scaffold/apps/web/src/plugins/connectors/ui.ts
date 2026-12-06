/**
 * `connectors` — the UI ASSEMBLY (`plugin.json` `scaffold.assembly.ui`), written by
 * `pnpm plugin convert`: the engine's unit (the package's `./ui`, which names no
 * pages) with the scaffold's pages attached by `withPages`. The UI barrel
 * imports this file. It is scaffold: an app may change what it attaches here, and the engine
 * never imports it back.
 *
 * It ships in the MAIN bundle: wiring only, every page through `lazy(() => import(…))`.
 */
import { withPages } from '@rocketflare/kit-sdk/ui-wiring'
import { connectorsUiEngine } from '@rocketflare/plugin-connectors/ui'
import {
  CONNECTORS_CALENDAR_GUARD,
  connectorsNav,
  connectorsRoutes,
  connectorsSettingsTabs,
} from './ui/routes'

export { CONNECTORS_CALENDAR_GUARD }

export const connectorsUi = withPages(connectorsUiEngine, {
  routes: connectorsRoutes,
  nav: connectorsNav,
  settingsTabs: connectorsSettingsTabs,
})
