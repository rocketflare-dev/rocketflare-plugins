/**
 * The door the plugin's SCAFFOLD reaches its ENGINE through (`rocketflare-plugin.json`
 * `entries.server`).
 *
 * The manifest sorts every file: the routes (`api/**`), the two pages (`ui/pages/**`), the UI
 * mount (`ui/routes.ts`) and the tests that drive them are SCAFFOLD — the example an app is handed
 * to rewrite when plugins move into packages. Everything else is ENGINE. A scaffold file imports
 * the engine only from here (or `ui/public.ts`, or the shared contracts), and the engine imports
 * the scaffold only through the two mounts (`api/mount.ts`, `ui/routes.ts`); `pnpm plugin check`
 * warns on any other edge.
 *
 * So this lists what the routes call — one service per handler, each taking the request context
 * whole — and what their tests reach. It is not the door OTHER plugins use: they contribute
 * through the `global-search.providers` extension and never import this plugin.
 */
export {
  InvalidSearchProviderError,
  installedProviders,
  setExtraProvidersForTests,
} from './services/registry'
export {
  getGlobalSearchSettingsAs,
  listSearchProvidersAs,
  searchEverythingAs,
  testGlobalSearchRerankAs,
  updateGlobalSearchSettingsAs,
} from './services/requests'
export { loadSettingsRow } from './services/settings'
export type { SearchProvider } from './types'
