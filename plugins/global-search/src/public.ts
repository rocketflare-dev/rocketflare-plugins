/**
 * The door the plugin's SCAFFOLD reaches its ENGINE through (`./public`).
 *
 * The scaffold (`scaffold/`: the routes, the two pages, the two assembly files and the tests that
 * drive them) is the example an app is handed to rewrite; the package is the ENGINE. A scaffold
 * file imports the engine only from here (or `./ui/public`, `./contracts`, `./server`, `./ui`),
 * and the engine never imports the scaffold.
 *
 * So this lists what the routes call — one service per handler, each taking the request context
 * whole — and what their tests reach. It is not the door OTHER plugins use: they contribute
 * through the `global-search.providers` extension and never import this plugin.
 */
export {
  claimedSources,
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
