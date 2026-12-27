/**
 * `m365`, the UI ASSEMBLY: the engine (the package's `./ui`) with this app's pages attached. Scaffold:
 * change what it attaches here. It ships in the MAIN bundle: wiring only, every page through `lazy()`.
 */
import { withPages } from '@rocketflare/kit-sdk/ui-wiring'
import { m365UiEngine } from '@rocketflare/plugin-m365/ui'
import { M365_CALENDAR_GUARD, m365Nav, m365Routes } from './ui/routes'

export { M365_CALENDAR_GUARD }

export const m365Ui = withPages(m365UiEngine, {
  routes: m365Routes,
  nav: m365Nav,
})
